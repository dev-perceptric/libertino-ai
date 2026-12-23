# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Everyone's days per year: what they got, took and have left."""

# Django imports
from django.db import transaction
from django.db.models.functions import Lower

# Third party imports
from rest_framework import serializers, status
from rest_framework.response import Response

# Module imports
from plane.app.permissions import ROLE, allow_permission
from plane.app.views.time_off.base import (
    NO_KIND,
    NOT_ON_THE_TEAM,
    NumberField,
    TimeOffBaseView,
    for_all,
    number,
    year_data,
)
from plane.db.models import TimeOffAllowance, User, WorkspaceMember
from plane.utils.activity import changes_between, record_activity
from plane.utils.api import asked_page, body, first_error, person_data, refuse
from plane.utils.client_portal import person_name
from plane.utils.time_off.away import kind_data
from plane.utils.time_off.balances import Balance, Balances
from plane.utils.time_off.count import share, year_of
from plane.utils.time_off.kinds import first_amount, joined_on, limited_kinds, per_year_on, running_year
from plane.utils.time_tracking import is_workspace_admin

HISTORY = ("amount", "carried_over", "own_per_year")


def balance_data(balance: Balance) -> dict:
    return {
        "given": number(balance.given),
        "carried_over": number(balance.carried_over),
        "carried_until": balance.carried_until,
        "lapsed": number(balance.lapsed),
        "taken": number(balance.taken),
        "planned": number(balance.planned),
        "waiting": number(balance.waiting),
        "left": number(balance.left),
        "over": number(balance.over),
    }


def sums_data(balances: Balances, user: User) -> list[dict]:
    """The running year of someone, for each kind with a number of days."""
    year, sums = balances.running(user), []
    for kind in balances.kinds.values():
        balance = balances.of(user, kind, year) if kind.archived_at is None else None
        if balance is None:
            continue
        following = balances.next(user, kind, year)
        changed_by = balance.allowance.changed_by
        sums.append(
            {
                "kind": kind_data(kind),
                **balance_data(balance),
                "note": balance.allowance.note,
                "changed_by": person_name(changed_by) if changed_by else None,
                "next_year": {
                    "first_day": following.year.first_day,
                    "given": number(following.given),
                    "carried_over": number(following.carried_over),
                    "planned": number(following.planned),
                    "waiting": number(following.waiting),
                    "left": number(following.left),
                    "over": number(following.over),
                },
            }
        )
    return sums


def person_sums(balances: Balances, member: WorkspaceMember) -> dict:
    """The same for admins, with what they can correct."""
    user, year, joined = member.member, balances.running(member.member), joined_on(member)
    sums = sums_data(balances, user)
    kinds = {str(kind.id): kind for kind in balances.kinds.values()}
    for row in sums:
        kind = kinds[row["kind"]["id"]]
        allowance = balances.of(user, kind, year).allowance
        whole = per_year_on(kind, year) if allowance.own_per_year is None else allowance.own_per_year
        suggested = share(whole, joined, year) if joined > year.first_day else None
        row.update(
            own_per_year=number(allowance.own_per_year),
            is_by_hand=allowance.is_by_hand,
            suggested=number(suggested),
        )
    return {"person": person_data(user), "joined_on": joined, "sums": sums}


class CorrectionSerializer(serializers.Serializer):
    person_id = serializers.UUIDField(error_messages=for_all(NOT_ON_THE_TEAM))
    kind_id = serializers.UUIDField(error_messages=for_all(NO_KIND))
    year_start = serializers.DateField(error_messages=for_all("Pick the year.", "datetime"))
    note = serializers.CharField(
        max_length=500,
        error_messages={
            **for_all("Add a note, so they know why it changed."),
            "max_length": "Keep the note under 500 characters.",
        },
    )
    amount = NumberField(required=False)
    # Null: worked out from the year before again
    carried_over = NumberField(required=False, allow_null=True)
    # Null: the same number as everyone
    own_per_year = NumberField(required=False, allow_null=True)

    def validate(self, data):
        if not any(field in data for field in HISTORY):
            raise serializers.ValidationError("Fill in the number you want to change.")
        return data


class ShareSerializer(serializers.Serializer):
    kind_id = serializers.UUIDField(error_messages=for_all(NO_KIND))
    starts_on = serializers.DateField(error_messages=for_all("Pick the day they start.", "datetime"))
    # Someone's own number. Without it, everyone's
    per_year = NumberField(required=False)

    def validate_starts_on(self, value):
        if not 2000 <= value.year < 2100:
            self.fields["starts_on"].fail("invalid")
        return value


class TimeOffAllowancesEndpoint(TimeOffBaseView):
    @allow_permission([ROLE.ADMIN, ROLE.MEMBER], level="WORKSPACE")
    def get(self, request, slug):
        """Your own sums. Everyone's with ``?scope=team``, for admins."""
        if request.query_params.get("scope") != "team":
            balances = Balances(self.workspace, [request.user])
            year = balances.running(request.user)
            data = {"year": year_data(year), "sums": sums_data(balances, request.user)}
            return Response({**data, "asks": self.asks(request.user)})
        if not is_workspace_admin(request.user, slug):
            return self.for_admins()
        team = self.team(slug)
        page = list(team.order_by(Lower("member__first_name"), Lower("member__last_name"), "id")[asked_page(request)])
        balances = Balances(self.workspace, [member.member for member in page])
        return Response(
            {
                "year": year_data(running_year(balances.settings, request.user)),
                "total": team.count(),
                "results": [person_sums(balances, member) for member in page],
            }
        )

    @allow_permission([ROLE.ADMIN], level="WORKSPACE")
    def patch(self, request, slug):
        """Correct one person's numbers of one year. Their own number counts from that year on."""
        serializer = CorrectionSerializer(data=body(request))
        if not serializer.is_valid():
            return refuse(first_error(serializer))
        data = serializer.validated_data
        member = self.team(slug).filter(member_id=data["person_id"]).first()
        if member is None:
            return self.not_on_the_team()
        kind = limited_kinds(self.workspace).filter(pk=data["kind_id"]).first()
        if kind is None:
            return self.no_kind()
        # Opens the running year if nobody did yet
        Balances(self.workspace, [member.member])
        with transaction.atomic():
            rows = list(
                TimeOffAllowance.objects.select_for_update(of=("self",))
                .select_related("workspace")
                .filter(workspace=self.workspace, person=member.member, kind=kind, year_start__gte=data["year_start"])
                .order_by("year_start")
            )
            if not rows or rows[0].year_start != data["year_start"]:
                return refuse("They have no days in that year yet.", status.HTTP_404_NOT_FOUND)
            for position, row in enumerate(rows):
                before = {field: getattr(row, field) for field in HISTORY}
                self.correct(row, kind, data, member, is_first=position == 0)
                changes = changes_between(before, {field: getattr(row, field) for field in HISTORY})
                if position == 0:
                    row.note, row.changed_by = data["note"], request.user
                row.save()
                record_activity(row, "updated", actor=request.user, changes=changes)
        return Response(person_sums(Balances(self.workspace, [member.member]), member))

    def correct(self, row, kind, data, member, *, is_first):
        """Later years only follow someone's own number, and only where nobody corrected it."""
        if "own_per_year" in data:
            row.own_per_year = data["own_per_year"]
            if is_first or not row.is_by_hand:
                settings = self.time_off_settings
                year = year_of(settings.years, row.year_start)
                row.amount = first_amount(kind, year, member, settings.created_at, row.own_per_year)
                row.is_by_hand = False
        if not is_first:
            return
        if "amount" in data:
            row.amount, row.is_by_hand = data["amount"], True
        if "carried_over" in data:
            row.carried_over = data["carried_over"]


class TimeOffShareEndpoint(TimeOffBaseView):
    @allow_permission([ROLE.ADMIN], level="WORKSPACE")
    def get(self, request, slug):
        """The part of a year's days for someone who starts on a date, to the nearest half."""
        serializer = ShareSerializer(data=request.query_params)
        if not serializer.is_valid():
            return refuse(first_error(serializer))
        data = serializer.validated_data
        kind = limited_kinds(self.workspace).filter(pk=data["kind_id"]).first()
        if kind is None:
            return self.no_kind()
        year = year_of(self.time_off_settings.years, data["starts_on"])
        per_year = data.get("per_year", per_year_on(kind, year))
        return Response({"amount": number(share(per_year, data["starts_on"], year))})
