# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""What an hour of each person costs, on the members page. Only for people who see all money."""

# Python imports
from datetime import timedelta

# Django imports
from django.db import transaction
from django.db.models import Q

# Third party imports
from rest_framework import serializers, status
from rest_framework.response import Response

# Module imports
from plane.app.permissions import ROLE, allow_permission
from plane.app.views.budget.asked import deny, read, texts
from plane.app.views.budget.base import TEAM, BudgetBaseView, amount_text, check_price, refuse
from plane.db.models import CostSettings, PersonCost, User, Workspace, WorkspaceMember
from plane.utils.activity import Change, changes_between, record_activity
from plane.utils.api import person_ref
from plane.utils.budget_periods import today_in
from plane.utils.client_portal import person_name
from plane.utils.person_costs import people_with_time
from plane.utils.working_time import WorkCalendar

ONLY_ALL = "Only people who see all money can open this."
AMOUNT = "Type an amount of zero or more."
SAME_DAY = "There's already a cost from that day. Change that one instead."
NOT_ON_THE_TEAM = "Pick someone from your team."


class CostSerializer(serializers.Serializer):
    amount = serializers.DecimalField(max_digits=14, decimal_places=2, min_value=0, error_messages=texts(AMOUNT))
    # Empty: from the start
    starts_on = serializers.DateField(
        allow_null=True, required=False, error_messages=texts("Pick the day this cost starts.")
    )


class NewCostSerializer(CostSerializer):
    user_id = serializers.UUIDField(error_messages=texts(NOT_ON_THE_TEAM))


class CostSettingsSerializer(serializers.Serializer):
    people_see_own = serializers.BooleanField(error_messages=texts("Say yes or no."))


def cost_data(cost):
    return {
        "id": str(cost.id),
        "amount": amount_text(cost.amount, cost.currency),
        "currency": cost.currency,
        "starts_on": cost.starts_on,
    }


def cost_facts(cost):
    return {"amount": amount_text(cost.amount, cost.currency), "starts_on": cost.starts_on}


class PersonCostBaseView(BudgetBaseView):
    def initial(self, request, *args, **kwargs):
        super().initial(request, *args, **kwargs)
        self.workspace = Workspace.objects.get(slug=kwargs["slug"])

    def check(self):
        if not self.money.sees_all:
            deny(ONLY_ALL)

    def people(self):
        """The team, and everyone who left and has time or a cost here."""
        members = WorkspaceMember.objects.filter(workspace=self.workspace, is_active=True, member__is_bot=False)
        team = members.filter(role__gte=ROLE.MEMBER.value, member__is_active=True)
        there = set(team.values_list("member_id", flat=True))
        guests = members.filter(role__lt=ROLE.MEMBER.value).values("member_id")
        people = User.objects.filter(
            Q(id__in=there)
            | Q(id__in=people_with_time(self.workspace))
            | Q(id__in=PersonCost.objects.filter(workspace=self.workspace).values("person_id"))
        ).exclude(id__in=guests)
        return people.select_related("avatar_asset").order_by("first_name", "last_name", "id"), there

    def answer(self):
        """Everyone with their costs. Someone who only sees their own gets that and nothing else."""
        sees_own = CostSettings.objects.filter(workspace=self.workspace, people_see_own=True).exists()
        people, there = self.people()
        if not self.money.sees_all:
            if not sees_own:
                deny(ONLY_ALL)
            people = people.filter(id=self.request.user.id)
        people = list(people)
        today = today_in(self.workspace)
        costs = {}
        for cost in PersonCost.objects.filter(workspace=self.workspace, person__in=people):
            costs.setdefault(cost.person_id, []).append(cost)
        monday = today - timedelta(days=today.weekday())
        week = [monday + timedelta(days=number) for number in range(7)]
        ids = [user.id for user in people]
        calendar = WorkCalendar(self.workspace, ids, week[0], week[-1], absences=False)
        rows = []
        for user in people:
            # The newest first, and the one from the start last
            own = sorted(costs.get(user.id, ()), key=lambda cost: (cost.starts_on is not None, cost.starts_on or today))
            own.reverse()
            now = next((cost for cost in own if cost.starts_on is None or cost.starts_on <= today), None)
            minutes = sum(calendar.normal(user.id, day) for day in week)
            rows.append(
                {
                    "user_id": str(user.id),
                    "name": person_name(user),
                    "avatar_url": user.avatar_url,
                    "has_left": user.id not in there,
                    "weekly_hours": round(minutes / 60, 2),
                    "current": {"amount": amount_text(now.amount, now.currency), "currency": now.currency}
                    if now
                    else None,
                    "costs": [cost_data(cost) for cost in own],
                }
            )
        return {
            "can_edit": self.money.sees_all,
            "can_change_settings": self.money.is_admin,
            **({"people_see_own": sees_own} if self.money.sees_all else {}),
            "currency": self.workspace.currency,
            "people": rows,
        }

    def check_day(self, person_id, starts_on, without=None):
        """One person's costs take turns, so two people who save the same day don't both get through."""
        list(User.objects.select_for_update(of=("self",)).filter(pk=person_id).values_list("id"))
        same = PersonCost.objects.filter(workspace=self.workspace, person_id=person_id, starts_on=starts_on)
        if starts_on is None:
            same = PersonCost.objects.filter(workspace=self.workspace, person_id=person_id, starts_on__isnull=True)
        if same.exclude(pk=without).exists():
            refuse(SAME_DAY, field="starts_on")


class PersonCostsEndpoint(PersonCostBaseView):
    @allow_permission(TEAM, level="WORKSPACE")
    def get(self, request, slug):
        return Response(self.answer())

    @allow_permission(TEAM, level="WORKSPACE")
    def post(self, request, slug):
        self.check()
        data = read(NewCostSerializer, request.data)
        people, _ = self.people()
        person = people.filter(pk=data["user_id"]).first()
        if person is None:
            refuse(NOT_ON_THE_TEAM, field="user_id")
        currency = self.workspace.currency
        check_price(data["amount"], currency, field="amount")
        with transaction.atomic():
            self.check_day(person.id, data.get("starts_on"))
            cost = PersonCost.objects.create(
                workspace=self.workspace,
                person=person,
                amount=data["amount"],
                currency=currency,
                starts_on=data.get("starts_on"),
            )
            changes = [Change("person", None, person_ref(person)), *changes_between({}, cost_facts(cost), {"amount"})]
            record_activity(cost, "created", actor=request.user, changes=changes)
        return Response(self.answer(), status=status.HTTP_201_CREATED)


class PersonCostEndpoint(PersonCostBaseView):
    def get_cost(self, cost_id):
        return PersonCost.objects.select_for_update().get(pk=cost_id, workspace=self.workspace)

    @allow_permission(TEAM, level="WORKSPACE")
    def patch(self, request, slug, cost_id):
        self.check()
        data = read(CostSerializer, request.data, partial=True)
        with transaction.atomic():
            cost = self.get_cost(cost_id)
            before = cost_facts(cost)
            check_price(data.get("amount"), cost.currency, field="amount")
            for name, value in data.items():
                setattr(cost, name, value)
            self.check_day(cost.person_id, cost.starts_on, without=cost.id)
            cost.save()
            changes = changes_between(before, cost_facts(cost), {"amount"})
            record_activity(cost, "updated", actor=request.user, changes=changes)
        return Response(self.answer())

    @allow_permission(TEAM, level="WORKSPACE")
    def delete(self, request, slug, cost_id):
        """Work from then on costs what the one before it says."""
        self.check()
        with transaction.atomic():
            cost = self.get_cost(cost_id)
            record_activity(cost, "deleted", actor=request.user)
            cost.delete()
        return Response(self.answer())


class CostSettingsEndpoint(PersonCostBaseView):
    @allow_permission([ROLE.ADMIN], level="WORKSPACE")
    def patch(self, request, slug):
        data = read(CostSettingsSerializer, request.data)
        CostSettings.objects.update_or_create(
            workspace=self.workspace, defaults={"people_see_own": data["people_see_own"]}
        )
        return Response(self.answer())
