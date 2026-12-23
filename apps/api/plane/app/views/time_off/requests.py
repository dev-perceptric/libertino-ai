# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Requests for time off, for the person and whoever decides for them."""

# Python imports
from uuid import UUID

# Third party imports
from rest_framework import serializers, status
from rest_framework.response import Response

# Module imports
from plane.app.permissions import ROLE, allow_permission
from plane.app.views.time_off.base import NO_KIND, NOT_ON_THE_TEAM, TimeOffBaseView, for_all, number, year_data
from plane.db.models import Approval, ApprovalState, TimeOff, TimeOffApprovedAs, TimeOffKind, TimeOffState, User
from plane.utils.api import asked_page, body, first_error, person_data, refuse
from plane.utils.approvals import today_of
from plane.utils.client_portal import person_name
from plane.utils.time_off.access import Reader
from plane.utils.time_off.approval import Facts, asked_afterwards
from plane.utils.time_off.away import (
    between,
    days_of,
    kind_data,
    time_off_rows,
    work_data,
    work_due,
)
from plane.utils.time_off.balances import Balances
from plane.utils.time_off.bookings import booked_data
from plane.utils.time_off.requests import (
    TimeOffError,
    cancel,
    change,
    check,
    check_days,
    send,
    tidy,
    withdraw_request,
)

GONE = "This time off isn't there anymore."
ONLY_THEIRS = "Only the person themselves can do this."
CLOSED = (TimeOffState.WITHDRAWN, TimeOffState.CANCELLED)


def _latest_approvals(rows: list[TimeOff]) -> dict[UUID, Approval]:
    """The last time each of these was asked."""
    found = Approval.objects.filter(kind="time_off", record_id__in=[row.id for row in rows])
    found = found.select_related("decided_by").order_by("record_id", "-created_at").distinct("record_id")
    return {approval.record_id: approval for approval in found}


def _answer(row: TimeOff, approval: Approval | None) -> dict | None:
    """What someone else said last."""
    if approval is None or approval.state not in (ApprovalState.APPROVED, ApprovalState.SENT_BACK):
        return None
    if approval.decided_by_id == row.person_id:
        return None
    return {
        "by": person_name(approval.decided_by) if approval.decided_by else None,
        "at": approval.decided_at,
        "note": approval.note,
    }


def file_data(asset) -> dict | None:
    return {"name": asset.attributes.get("name"), "size": int(asset.size)} if asset else None


def can_do(row: TimeOff, reader: Reader) -> dict[str, bool]:
    is_own, waits = row.person_id == reader.user.id, row.state == TimeOffState.WAITING
    is_theirs = is_own and (waits or row.state == TimeOffState.SENT_BACK)
    is_over = row.last_day is not None and row.last_day <= today_of(row.person)
    return {
        "change": is_theirs,
        "withdraw": is_theirs,
        "cancel": row.state == TimeOffState.APPROVED and (reader.is_admin or (is_own and not is_over)),
        "decide": waits and reader.decides_for(row.person_id),
        "add_file": row.state not in CLOSED and (is_own or reader.is_admin),
    }


def requests_data(rows: list[TimeOff], reader: Reader, facts: Facts | None = None) -> list[dict]:
    """Requests in full, so only for a reader who ``sees`` them."""
    if not rows:
        return []
    facts, approvals = facts or Facts(rows), _latest_approvals(rows)
    return [
        {
            "id": str(row.id),
            "person": person_data(row.person),
            "kind": kind_data(row.kind),
            "first_day": row.first_day,
            "last_day": row.last_day,
            "first_is_half": row.first_is_half,
            "last_is_half": row.last_is_half,
            "minutes": row.minutes,
            "amount": number(facts.amount(row)),
            "state": str(row.state),
            "approved_as": str(row.approved_as),
            "asked_at": row.created_at,
            "asked_afterwards": asked_afterwards(row),
            "added_by": person_name(row.created_by) if row.approved_as == TimeOffApprovedAs.ADDED else None,
            "note": row.note,
            # Only for who can open it. A stand-in can't
            "file": file_data(row.file) if reader.knows_all_of(row.person_id) else None,
            "answer": _answer(row, approvals.get(row.id)),
            "waits_for": [person_name(user) for user in reader.team.of(row.person)]
            if row.state == TimeOffState.WAITING
            else [],
            "can": can_do(row, reader),
        }
        for row in rows
    ]


def request_data(row: TimeOff, reader: Reader) -> dict:
    return requests_data([row], reader)[0]


def years_data(years: list[tuple]) -> list[dict]:
    return [
        {
            **year_data(balance.year),
            "amount": number(amount),
            "left_after": number(balance.left),
            "over": number(balance.over),
        }
        for balance, amount in years
    ]


def full_data(row: TimeOff, reader: Reader) -> dict:
    """One request, with what to know before answering it."""
    facts = Facts([row])
    [data] = requests_data([row], reader, facts)
    years = years_data(facts.years(row))
    approval = data["can"]["decide"] and _latest_approvals([row]).get(row.id)
    return {
        **data,
        "approval_id": str(approval.id) if approval else None,
        "years": years,
        "left_after": min((year["left_after"] for year in years), default=None),
        "over": max((year["over"] for year in years), default=0),
        "away_too": facts.away_too(row),
        "work": work_data(work_due(row.person, row.workspace, *facts.days(row)), reader.user),
        "booked": booked_data(row, *facts.days(row), reader.user),
    }


DAY = for_all("Pick the days.", "datetime")


class RequestSerializer(serializers.Serializer):
    kind_id = serializers.UUIDField(error_messages=for_all(NO_KIND))
    first_day = serializers.DateField(error_messages=DAY)
    last_day = serializers.DateField(error_messages=DAY)
    first_is_half = serializers.BooleanField(required=False, error_messages=for_all("Say if it's half a day."))
    last_is_half = serializers.BooleanField(required=False, error_messages=for_all("Say if it's half a day."))
    minutes = serializers.IntegerField(
        required=False, allow_null=True, error_messages=for_all("Fill in the hours.", "max_string_length")
    )
    note = serializers.CharField(
        required=False,
        allow_blank=True,
        max_length=2000,
        error_messages={**for_all("Write the note as text."), "max_length": "Keep the note under 2,000 characters."},
    )


class AskSerializer(RequestSerializer):
    person_id = serializers.UUIDField(required=False, error_messages=for_all(NOT_ON_THE_TEAM))


class PreviewSerializer(AskSerializer):
    request_id = serializers.UUIDField(required=False, error_messages=for_all(GONE))


class FiltersSerializer(serializers.Serializer):
    scope = serializers.ChoiceField(
        choices=["mine", "team"], default="mine", error_messages=for_all("Ask for mine or team.", "invalid_choice")
    )
    state = serializers.ChoiceField(
        choices=TimeOffState.values, required=False, error_messages=for_all("Pick a state.", "invalid_choice")
    )
    person = serializers.UUIDField(required=False, error_messages=for_all(NOT_ON_THE_TEAM))
    first = serializers.DateField(required=False, error_messages=DAY)
    last = serializers.DateField(required=False, error_messages=DAY)


class RequestBaseView(TimeOffBaseView):
    def rows(self):
        """What this reader may see in full."""
        ids = self.reader.rows().values("id")
        return time_off_rows(self.workspace.id).filter(id__in=ids).select_related("created_by")

    def get_row(self, pk) -> TimeOff:
        row = self.rows().filter(pk=pk).first()
        if row is None:
            raise TimeOffError(GONE, status.HTTP_404_NOT_FOUND)
        return row

    def get_own(self, pk) -> TimeOff:
        row = self.get_row(pk)
        if row.person_id != self.request.user.id:
            raise TimeOffError(ONLY_THEIRS, status.HTTP_403_FORBIDDEN)
        return row

    def get_kind(self, kind_id, current: TimeOffKind | None = None) -> TimeOffKind:
        """One to choose from. A request can keep the kind it has after that was archived."""
        if current and current.id == kind_id:
            return current
        kind = TimeOffKind.objects.filter(workspace=self.workspace, pk=kind_id, archived_at=None).first()
        if kind is None:
            raise TimeOffError(NO_KIND, status.HTTP_404_NOT_FOUND)
        return kind

    def get_person(self, person_id) -> User:
        """Yourself, or for an admin anyone on the team."""
        if person_id in (None, self.request.user.id):
            return self.request.user
        if not self.reader.is_admin:
            raise TimeOffError("Only admins add time off for someone else.", status.HTTP_403_FORBIDDEN)
        if person_id not in self.reader.team.members:
            raise TimeOffError(NOT_ON_THE_TEAM, status.HTTP_404_NOT_FOUND)
        return self.reader.team.members[person_id].member


class TimeOffRequestsEndpoint(RequestBaseView):
    @allow_permission([ROLE.ADMIN, ROLE.MEMBER], level="WORKSPACE")
    def get(self, request, slug):
        """Your own requests, or with ``?scope=team`` those of the people you decide for."""
        serializer = FiltersSerializer(data=request.query_params)
        if not serializer.is_valid():
            return refuse(first_error(serializer))
        asked, page = serializer.validated_data, asked_page(request)
        rows, own = self.rows(), {"person": request.user}
        rows = rows.filter(**own) if asked["scope"] == "mine" else rows.exclude(**own)
        if person_id := asked.get("person"):
            rows = rows.filter(person_id=person_id)
            # Admins still find people who left
            if person_id not in self.reader.team.members and not rows.exists():
                return self.not_on_the_team()
            if person_id != request.user.id and not self.reader.decides_for(person_id):
                return self.not_on_the_team()
        if state := asked.get("state"):
            rows = rows.filter(state=state)
        if first := asked.get("first"):
            rows = rows.filter(between(first, asked.get("last", first.max)))
        elif last := asked.get("last"):
            rows = rows.filter(first_day__lte=last)
        found = list(rows.order_by("-first_day", "-created_at", "id")[page])
        return Response(
            {
                "total": rows.count(),
                "is_decider": self.reader.is_decider,
                "results": requests_data(found, self.reader),
            }
        )

    @allow_permission([ROLE.ADMIN, ROLE.MEMBER], level="WORKSPACE")
    def post(self, request, slug):
        serializer = AskSerializer(data=body(request))
        if not serializer.is_valid():
            return refuse(first_error(serializer))
        data = serializer.validated_data
        person, kind = self.get_person(data.pop("person_id", None)), self.get_kind(data.pop("kind_id"))
        row = send(TimeOff(workspace=self.workspace, person=person, kind=kind, **data), actor=request.user)
        return Response(request_data(self.get_row(row.id), self.reader), status=status.HTTP_201_CREATED)


class TimeOffPreviewEndpoint(RequestBaseView):
    @allow_permission([ROLE.ADMIN, ROLE.MEMBER], level="WORKSPACE")
    def get(self, request, slug):
        """What these days take and what's there then, before asking. Saves no request."""
        serializer = PreviewSerializer(data=request.query_params)
        if not serializer.is_valid():
            return refuse(first_error(serializer))
        data = serializer.validated_data
        person = self.get_person(data.pop("person_id", None))
        # With the id of the request that changes, that one isn't in its own way
        old = self.get_own(data.pop("request_id")) if "request_id" in data else None
        kind = self.get_kind(data.pop("kind_id"), old and old.kind)
        row = TimeOff(workspace=self.workspace, person=person, kind=kind, **data)
        if old:
            row.id = old.id
        tidy(row)
        try:
            check_days(row)
        except TimeOffError as error:
            return Response(self.answer(row, problem=error.message))
        try:
            check(row, actor=request.user)
        except TimeOffError as error:
            return Response(self.answer(row, **self.count(row), problem=error.message))
        return Response(self.answer(row, **self.count(row)))

    def answer(self, row, **known) -> dict:
        asks = self.asks(row.person)
        for_someone_else = row.person_id != self.request.user.id
        return {
            "amount": 0,
            "unit": str(row.kind.unit),
            "skipped": [],
            "days_off": 0,
            "years": [],
            "is_past": row.first_day < today_of(row.person),
            "needs_approval": row.kind.needs_approval and bool(asks) and not for_someone_else,
            # Who gets to know, also when they don't have to answer
            "asks": [] if for_someone_else else asks,
            "problem": None,
            "work": {"items": [], "hidden": 0},
            "booked": {"items": [], "hidden": False},
            "away_too": [],
            **known,
        }

    def count(self, row) -> dict:
        balances = Balances(self.workspace, [row.person], leave_out=row.id, add=row)
        facts = Facts([row], balances=balances)
        calendar = facts.calendar
        off = [day for day in days_of(row, row.last_day) if not calendar.working(row.person_id, day)]
        holidays = {day: name for day in off if (name := self.holiday(calendar, row, day))}
        return {
            "amount": number(facts.amount(row)),
            "skipped": [{"date": day, "name": name} for day, name in holidays.items()],
            "days_off": len(off) - len(holidays),
            "years": years_data(facts.years(row)),
            "work": work_data(work_due(row.person, self.workspace, row.first_day, row.last_day), self.request.user),
            "booked": booked_data(row, row.first_day, row.last_day, self.request.user),
            "away_too": facts.away_too(row),
        }

    @staticmethod
    def holiday(calendar, row, day) -> str | None:
        """The public holiday that makes a day free. On a weekend it takes nothing."""
        return calendar.holiday(row.person_id, day) if calendar.normal(row.person_id, day) else None


class TimeOffRequestEndpoint(RequestBaseView):
    @allow_permission([ROLE.ADMIN, ROLE.MEMBER], level="WORKSPACE")
    def get(self, request, slug, pk):
        return Response(full_data(self.get_row(pk), self.reader))

    @allow_permission([ROLE.ADMIN, ROLE.MEMBER], level="WORKSPACE")
    def patch(self, request, slug, pk):
        """Change it while it waits, or send it again after it came back."""
        row = self.get_own(pk)
        serializer = RequestSerializer(data=body(request), partial=True)
        if not serializer.is_valid():
            return refuse(first_error(serializer))
        data = serializer.validated_data
        if "kind_id" in data:
            data["kind"] = self.get_kind(data.pop("kind_id"), row.kind)
        change(row, data, actor=request.user)
        return Response(request_data(self.get_row(pk), self.reader))


class TimeOffWithdrawEndpoint(RequestBaseView):
    @allow_permission([ROLE.ADMIN, ROLE.MEMBER], level="WORKSPACE")
    def post(self, request, slug, pk):
        withdraw_request(self.get_own(pk), by=request.user)
        return Response(request_data(self.get_row(pk), self.reader))


class TimeOffCancelEndpoint(RequestBaseView):
    @allow_permission([ROLE.ADMIN, ROLE.MEMBER], level="WORKSPACE")
    def post(self, request, slug, pk):
        """Give days back. With ``{"all": true}`` an admin also takes back the days that are over."""
        row, all_days = self.get_row(pk), body(request).get("all") is True
        if not self.reader.is_admin and (all_days or row.person_id != request.user.id):
            text = "Only admins can cancel days that are over." if row.person_id == request.user.id else ONLY_THEIRS
            return refuse(text, status.HTTP_403_FORBIDDEN)
        cancel(row, by=request.user, is_admin=self.reader.is_admin, all_days=all_days)
        return Response(request_data(self.get_row(pk), self.reader))
