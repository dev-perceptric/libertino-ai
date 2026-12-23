# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Budgets: make one, look at what's left, and put time on it that landed nowhere."""

# Django imports
from django.db import transaction
from django.db.models import Max

# Third party imports
from rest_framework import serializers, status
from rest_framework.exceptions import PermissionDenied
from rest_framework.response import Response

# Module imports
from plane.app.permissions import allow_permission
from plane.app.views.budget.base import TEAM, attention_order, budget_data, refuse
from plane.app.views.budget.detail import BudgetDetailView, unplaced_time
from plane.app.views.budget.line import MAX_LINES, LineSerializer, add_lines
from plane.app.views.time_tracking import entries_data
from plane.db.models import (
    Billing,
    Budget,
    BudgetCounter,
    BudgetState,
    ClientCompany,
    Project,
    TimeEntry,
    Workspace,
    WorkspaceMember,
)
from plane.utils.budget import budget_sums, entry_worths, usual_price
from plane.utils.time_tracking import ProjectClients, entries_with_client, team_project_ids

MAX_PAGE = 200
MAX_ENTRIES = 500
FIELDS = ("name", "starts_on", "ends_on", "po_number", "note", "state")


class BudgetSerializer(serializers.Serializer):
    name = serializers.CharField(max_length=120)
    # Left out: the client of the project
    client_id = serializers.UUIDField(required=False)
    # Empty: work that isn't in a project
    project_id = serializers.UUIDField(required=False, allow_null=True)
    # Left out: what the client pays in
    currency = serializers.RegexField(r"^[A-Z]{3}$", required=False)
    starts_on = serializers.DateField(required=False, allow_null=True)
    ends_on = serializers.DateField(required=False, allow_null=True)
    owner_id = serializers.UUIDField(required=False, allow_null=True)
    po_number = serializers.CharField(max_length=60, allow_blank=True, required=False)
    note = serializers.CharField(max_length=2000, allow_blank=True, required=False)
    state = serializers.ChoiceField(choices=BudgetState.choices, required=False)


class NewBudgetSerializer(BudgetSerializer):
    lines = LineSerializer(many=True, max_length=MAX_LINES, required=False)


class BudgetFilterSerializer(serializers.Serializer):
    state = serializers.ChoiceField(choices=BudgetState.choices, required=False)
    client = serializers.UUIDField(required=False, source="client_id")
    project = serializers.UUIDField(required=False, source="project_id")


class PageSerializer(serializers.Serializer):
    limit = serializers.IntegerField(min_value=1, max_value=MAX_PAGE, default=50)
    offset = serializers.IntegerField(min_value=0, default=0)


class PlaceSerializer(serializers.Serializer):
    service_id = serializers.UUIDField()
    entry_ids = serializers.ListField(child=serializers.UUIDField(), min_length=1, max_length=MAX_ENTRIES)


class BudgetSaver:
    """Checks who a budget is for and who looks after it, and saves it."""

    def __init__(self, user, money):
        self.user = user
        self.money = money

    def save(self, budget, data):
        is_new = budget._state.adding
        is_finishing = data.get("state") == BudgetState.FINISHED and budget.state != BudgetState.FINISHED
        changed = [field for field in FIELDS if field in data]
        if is_new or {"client_id", "project_id", "currency"} & set(data):
            self.set_client(budget, data)
            changed += ["client", "project", "currency"]
        for field in FIELDS:
            setattr(budget, field, data.get(field, getattr(budget, field)))
        if budget.starts_on and budget.ends_on and budget.ends_on < budget.starts_on:
            refuse("The last day is before the first one.", field="ends_on")
        if self.set_owner(budget, data):
            changed.append("owner")
        budget.save(**({} if is_new else {"update_fields": [*changed, "updated_at", "updated_by"]}))
        if is_finishing:
            self.keep_prices(budget)

    @staticmethod
    def keep_prices(budget):
        """A finished budget stays as it is, so lines that followed the client's rate get today's as their own."""
        for line in budget.services.filter(billing=Billing.HOURS, price__isnull=True):
            line.price = usual_price(budget, line.unit)
            line.version += 1
            line.save(update_fields=["price", "version", "updated_at", "updated_by"])

    def set_client(self, budget, data):
        project_id = data.get("project_id", budget.project_id)
        if project_id and project_id != budget.project_id:
            self.check_project(budget, project_id)
        client_id = data.get("client_id", budget.client_id)
        if project_id:
            client_id = self.client_of_project(budget, project_id, client_id, is_given="client_id" in data)
        clients = ClientCompany.objects.select_related("workspace").filter(workspace=budget.workspace)
        client = clients.filter(pk=client_id).first() if client_id else None
        if client is None:
            refuse("Pick a client.", field="client_id")
        if client.id != budget.client_id:
            self.check_client(client)
        has_lines = not budget._state.adding and budget.services.exists()
        # A client's currency is copied. Prices that were agreed stay in the currency they're in
        usual = client.pays_in if client.id != budget.client_id and not has_lines else budget.currency
        currency = data.get("currency", usual)
        if has_lines and currency != budget.currency:
            refuse("The currency can't change once there are lines.", field="currency")
        budget.client, budget.project_id, budget.currency = client, project_id, currency

    def check_project(self, budget, project_id):
        projects = Project.objects.filter(workspace=budget.workspace, archived_at__isnull=True)
        if not self.money.sees_all:
            projects = projects.filter(id__in=team_project_ids(self.user, budget.workspace.slug))
        if not projects.filter(pk=project_id).exists():
            refuse("Pick a project you work in.", field="project_id")

    def check_client(self, client):
        """A new line copies the client's rate, so only someone who works for a client gets to pick them."""
        if self.money.sees_all:
            return
        slug = client.workspace.slug
        if not ProjectClients(slug).projects_of[client.id] & team_project_ids(self.user, slug):
            refuse("Pick a client you work for.", field="client_id")

    def client_of_project(self, budget, project_id, client_id, is_given):
        """The client of the project. With more than one, somebody has to say which."""
        projects_of = ProjectClients(budget.workspace.slug).projects_of
        choices = [company_id for company_id, project_ids in projects_of.items() if project_id in project_ids]
        if not choices:
            refuse("This project has no client yet. Add one on the Clients page first.", field="project_id")
        if client_id in choices:
            return client_id
        if is_given:
            refuse("This client isn't in the project.", field="client_id")
        if len(choices) > 1:
            refuse("This project has more than one client. Pick the one this budget is for.", field="client_id")
        return choices[0]

    def set_owner(self, budget, data):
        """Someone who only sees their own budgets keeps them. Others can hand one to anybody on the team.

        Answers whether the owner was set.
        """
        if not self.money.sees_all and data.get("owner_id", self.user.id) != self.user.id:
            raise PermissionDenied("Ask an admin to give this budget to someone else.")
        if self.money.sees_all and "owner_id" in data:
            owner_id = data["owner_id"]
            team = WorkspaceMember.objects.filter(
                workspace=budget.workspace, role__in=[role.value for role in TEAM], is_active=True
            )
            if owner_id and not team.filter(member_id=owner_id).exists():
                refuse("Pick someone from the team.", field="owner_id")
            budget.owner_id = owner_id
            return True
        if budget._state.adding:
            budget.owner = self.user
            return True
        return False


def next_budget_number(workspace):
    """The number after the last one that was given. The workspace is locked, so two budgets never get the same."""
    counter, _ = BudgetCounter.objects.get_or_create(workspace=workspace)
    used = Budget.all_objects.filter(workspace=workspace).aggregate(last=Max("number"))["last"] or 0
    counter.last = max(counter.last, used) + 1
    counter.save(update_fields=["last", "updated_at"])
    return counter.last


class BudgetsEndpoint(BudgetDetailView):
    @allow_permission(TEAM, level="WORKSPACE")
    def get(self, request, slug):
        """Budgets with what's left, the ones that need a look first."""
        serializer = BudgetFilterSerializer(data=request.query_params)
        serializer.is_valid(raise_exception=True)
        budgets = list(self.budgets().filter(**serializer.validated_data))
        sums = budget_sums(budgets, self.today)
        rows = [budget_data(budget, sums[budget.id], self.money.sees(budget)) for budget in budgets]
        rows.sort(key=attention_order)
        return Response({"can_create": self.money.sees_some, "budgets": rows})

    @allow_permission(TEAM, level="WORKSPACE")
    def post(self, request, slug):
        if not self.money.sees_some:
            raise PermissionDenied("Ask an admin if you need to make budgets.")
        serializer = NewBudgetSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        data = serializer.validated_data
        with transaction.atomic():
            # Two new budgets at the same moment each get their own number
            workspace = Workspace.objects.select_for_update().get(slug=slug)
            budget = Budget(workspace=workspace, number=next_budget_number(workspace))
            BudgetSaver(request.user, self.money).save(budget, data)
            add_lines(budget, data.get("lines", []))
        return self.detail(budget.id, status.HTTP_201_CREATED)


class BudgetEndpoint(BudgetDetailView):
    @allow_permission(TEAM, level="WORKSPACE")
    def get(self, request, slug, budget_id):
        return self.detail(budget_id)

    @allow_permission(TEAM, level="WORKSPACE")
    def patch(self, request, slug, budget_id):
        serializer = BudgetSerializer(data=request.data, partial=True)
        serializer.is_valid(raise_exception=True)
        # Reopening and the note always work
        is_locked = bool(set(serializer.validated_data) - {"state", "note", "po_number"})
        with transaction.atomic():
            budget = self.budget_to_change(budget_id, is_locked_when_finished=is_locked, for_update=True)
            BudgetSaver(request.user, self.money).save(budget, serializer.validated_data)
        return self.detail(budget_id)

    @allow_permission(TEAM, level="WORKSPACE")
    def delete(self, request, slug, budget_id):
        """The hours stay with the project, and can go on another budget."""
        with transaction.atomic():
            budget = self.budget_to_change(budget_id, is_locked_when_finished=False, for_update=True)
            TimeEntry.objects.filter(service__budget=budget).update(service=None)
            budget.delete()
        return Response(status=status.HTTP_204_NO_CONTENT)


class BudgetTimeBaseView(BudgetDetailView):
    def respond(self, budget, entries):
        serializer = PageSerializer(data=self.request.query_params)
        serializer.is_valid(raise_exception=True)
        offset, limit = serializer.validated_data["offset"], serializer.validated_data["limit"]
        slug = budget.workspace.slug
        clients = ProjectClients(slug)
        entries = entries.order_by("-date", "-created_at", "id")
        ids = list(entries.values_list("id", flat=True)[offset : offset + limit])
        page = entries.filter(id__in=ids)
        worths = entry_worths(page, clients, self.today) if self.money.sees(budget) else None
        rows = entries_data(page, clients, self.request.user, slug, worths)
        return Response({"total": entries.count(), "entries": rows})


class BudgetTimeEndpoint(BudgetTimeBaseView):
    @allow_permission(TEAM, level="WORKSPACE")
    def get(self, request, slug, budget_id):
        """The time on this budget, the newest first."""
        budget = self.get_budget(budget_id)
        return self.respond(budget, entries_with_client(slug).filter(service__budget=budget))


class BudgetUnplacedEndpoint(BudgetTimeBaseView):
    @allow_permission(TEAM, level="WORKSPACE")
    def get(self, request, slug, budget_id):
        """Time in this project that isn't on a budget."""
        budget = self.get_budget(budget_id)
        return self.respond(budget, unplaced_time(budget))

    @allow_permission(TEAM, level="WORKSPACE")
    def post(self, request, slug, budget_id):
        """Put that time on a line, many entries at once."""
        budget = self.budget_to_change(budget_id)
        if budget.project_id and not self.can_place_time(budget):
            raise PermissionDenied("Ask someone in this project to place its time.")
        serializer = PlaceSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        line = budget.services.filter(pk=serializer.validated_data["service_id"], closed_at__isnull=True).first()
        if line is None:
            refuse("Pick a line that's open.", field="service_id")
        entries = unplaced_time(budget).filter(id__in=serializer.validated_data["entry_ids"])
        TimeEntry.objects.filter(id__in=list(entries.values_list("id", flat=True))).update(service=line)
        return self.detail(budget_id)
