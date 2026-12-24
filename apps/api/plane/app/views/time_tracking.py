# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Time tracking: the timer, the time on a work item and the workspace's time report."""

# Python imports
from collections import defaultdict
from decimal import Decimal
from uuid import uuid4

# Django imports
from django.db import IntegrityError, transaction
from django.db.models import Q, Sum
from django.utils import timezone
from django.utils.functional import cached_property

# Third party imports
from rest_framework import serializers, status
from rest_framework.exceptions import PermissionDenied
from rest_framework.response import Response

# Module imports
from plane.app.permissions import ROLE, allow_permission
from plane.app.views.base import BaseAPIView
from plane.db.models import (
    Billing,
    Budget,
    BudgetKind,
    BudgetState,
    ClientSees,
    EntryApproval,
    EntrySource,
    Issue,
    Project,
    TimeEntry,
    Timer,
    User,
    WorkItemService,
    Workspace,
)
from plane.utils.activity import record_activity
from plane.utils.approvals import Approvers
from plane.utils.budget import budget_sums, entry_worths
from plane.utils.budget_limits import budget_changed, check_room
from plane.utils.budget_lines import LinePicker, forget_line, takes
from plane.utils.budget_periods import open_for, retainer_periods
from plane.utils.client_portal import person_name
from plane.utils.modules import NeedsModule, module_on
from plane.utils.money import Money
from plane.utils.portal_budget import time_taken_off
from plane.utils.time_approval import Held
from plane.utils.time_entries import (
    CLOSED_PROJECT,
    billed_after,
    entry_values,
    place,
    record_entry,
    tell_person,
    told_values,
)
from plane.utils.time_errors import Conflict, refuse
from plane.utils.time_locks import COUNTS, all_locks, approval_is_on, check_locks, check_unlocked, lock_data, locks_for
from plane.utils.time_tracking import (
    IS_BILLED,
    MAX_MINUTES,
    ProjectClients,
    admin_project_ids,
    billed_minutes,
    editable_entries,
    entries_with_client,
    is_workspace_admin,
    latest_date,
    running_timers,
    team_project_ids,
    work_item_client,
    work_item_label,
)

TEAM = [ROLE.ADMIN, ROLE.MEMBER]
# What saving an entry needs of it
ENTRY_PARTS = ("issue", "user", "project", "workspace", "approved_by", "service__budget")
MAX_PAGE = 1000
# What an approver can put right in hours that wait for them. The hours themselves are up to who worked them
FIXES = {"service_id", "issue_id", "is_billable", "note", "is_confirmed", "split"}


class EntrySerializer(serializers.Serializer):
    minutes = serializers.IntegerField(min_value=1, max_value=MAX_MINUTES)
    date = serializers.DateField()
    note = serializers.CharField(max_length=500, allow_blank=True, required=False)
    is_billable = serializers.BooleanField(required=False)
    # What the client is billed. Left out: the same as the minutes
    billable_minutes = serializers.IntegerField(min_value=0, max_value=MAX_MINUTES, required=False)
    # The line of a budget. Left out: the app picks one. Empty: no line
    service_id = serializers.UUIDField(required=False, allow_null=True)
    # Where it belongs and whose it is. Left out: it stays
    project_id = serializers.UUIDField(required=False)
    issue_id = serializers.UUIDField(required=False, allow_null=True)
    user_id = serializers.UUIDField(required=False)
    # When it goes past the hours of a line: save it anyway, or put what doesn't fit on no line
    is_confirmed = serializers.BooleanField(required=False)
    split = serializers.BooleanField(required=False)

    def validate_date(self, value):
        if value > latest_date():
            raise serializers.ValidationError("Pick today or an earlier day.")
        return value


class DaySerializer(serializers.Serializer):
    # The reader's own day, which a fixed price is earned by. Left out: the server's
    today = serializers.DateField(required=False)

    @classmethod
    def read(cls, request):
        serializer = cls(data=request.query_params)
        serializer.is_valid(raise_exception=True)
        return serializer.validated_data.get("today") or timezone.now().date()


class ReportSerializer(serializers.Serializer):
    start = serializers.DateField()
    end = serializers.DateField()
    # "none" is the team's own work
    client = serializers.CharField(required=False)
    limit = serializers.IntegerField(min_value=1, max_value=MAX_PAGE, default=50)
    offset = serializers.IntegerField(min_value=0, default=0)
    # Just the ids, to pick all of them at once
    only = serializers.ChoiceField(choices=["ids"], required=False)

    def validate_client(self, value):
        return None if value == "none" else serializers.UUIDField().to_internal_value(value)


class LineQuerySerializer(serializers.Serializer):
    # Left out: every line that takes time, whatever the day
    date = serializers.DateField(required=False)


class ChooseLineSerializer(serializers.Serializer):
    # Empty: no line
    service_id = serializers.UUIDField(allow_null=True)


class TimerSerializer(serializers.Serializer):
    """What a timer is for. All of it can be filled in later."""

    issue_id = serializers.UUIDField(required=False, allow_null=True)
    project_id = serializers.UUIDField(required=False, allow_null=True)
    note = serializers.CharField(max_length=500, allow_blank=True, required=False)
    is_running = serializers.BooleanField(required=False)


class StartTimerSerializer(TimerSerializer):
    is_running = None
    # Save the timer that is already going, then start this one
    save_current = serializers.BooleanField(default=False)
    # Today for the person, for the time that gets saved
    date = serializers.DateField(required=False)


class StopTimerSerializer(EntrySerializer):
    # Keep the time under To finish, and say later what it was for
    later = serializers.BooleanField(default=False)


CANT_TAKE_IT = "This line can't take this time. Pick another line, or save the time without one."


class EntryMoved(Conflict):
    """Someone changed this entry between looking at it and saving it."""

    def __init__(self):
        super().__init__("Someone changed these hours just now. Look again.", code="changed")


def lock_entry(entry):
    """The entry as it is now. Nobody changes or invoices it until this is saved."""
    entries = TimeEntry.objects.select_for_update(no_key=True, of=("self",)).select_related(*ENTRY_PARTS)
    return entries.get(pk=entry.pk)


CANT_TAKE_IT = "This line can't take this time. Pick another line, or save the time without one."


class EntrySaver:
    """Fills in an entry: the line it lands on and what the client is billed."""

    def __init__(self, user, slug, is_fix=False):
        """``is_fix``: they don't run this project, and put hours right that wait for their yes."""
        self.is_fix = is_fix
        self.money = Money(user, slug)
        self.picker = LinePicker(slug)
        # Without budgets nobody sees lines, so time gets none and keeps the one it has
        self.has_lines = module_on(slug, "budgets")
        self.admin_of = admin_project_ids(user, slug)
        # The line of the last entry that was full, so some or all of its time has none
        self.full_line = None

    def can_bill(self, project_id):
        """Whether this person can bill other hours than were worked."""
        return self.money.sees_some or project_id in self.admin_of

    def save(self, entry, data):
        """Save new or changed time, write it in the history and tell the person whose time it is.

        It takes turns with others in the order week, budget, line, entry.

        Answers the minutes that ended up without a line because their line was full.
        """
        try:
            return self._save(entry, data)
        except EntryMoved:
            # What was checked was about the old numbers, so all of it starts again
            entry = TimeEntry.objects.select_related(*ENTRY_PARTS).get(pk=entry.pk)
            return self._save(entry, data)

    def _save(self, entry, data):
        with transaction.atomic():
            is_new = entry._state.adding
            goes_to = (data.get("user_id") or entry.user_id, data.get("date", entry.date))
            held = Held(self.workspace, [] if is_new else [entry], [goes_to], by=self.money.user)
            if held and not is_new:
                read_again(entry, held)
            if self.is_fix and entry.approval != EntryApproval.WAITING:
                raise Conflict("These hours don't wait for your answer anymore. Reload the page.", code="changed")
            before, old_line = self.what_counts(entry), entry.service
            old_locks, old_fields = [] if is_new else self.locks_on(entry), self.lockable(entry)
            old_values, old_user = None if is_new else entry_values(entry), entry.user
            # For whoever loses these hours: where they go from here isn't always theirs to know
            was = told_values(entry)
            is_elsewhere = self.place(entry, data)
            for field in ("minutes", "date", "note"):
                setattr(entry, field, data.get(field, getattr(entry, field)))
            entry.billable_minutes = self.billed(entry, data, *before[:2])
            entry.is_billable = entry.billable_minutes > 0
            is_moved = is_new or is_elsewhere or entry.date != before[2]
            if self.has_lines and (is_moved or "service_id" in data):
                client_id = self.client_of(entry)
                for paying_id in [client_id] if client_id or entry.issue else self.picker.clients_in(entry.project_id):
                    open_for(self.picker.slug, entry.project_id, paying_id, entry.date)
                if "service_id" in data:
                    entry.service = self.chosen_line(entry, data["service_id"], client_id, is_moved, is_elsewhere)
                elif is_elsewhere and not is_new:
                    entry.service = self.picker.pick_again(entry)
                elif is_new or (entry.service and not takes(entry.service, entry.date)):
                    entry.service = self.picker.pick(entry.issue, entry.user, entry.date, entry.project_id)
            elif is_elsewhere and entry.service and not self.is_for_them(entry):
                entry.service = None
            if self.what_counts(entry) != before:
                # Whoever finishes a budget waits for this, or this waits for them
                budget_ids = {line.budget_id for line in (old_line, entry.service) if line}
                still_open = {budget_id for budget_id in sorted(budget_ids) if still_takes_time(budget_id)}
                if entry.service and entry.service != old_line and entry.service.budget_id not in still_open:
                    if "service_id" in data:
                        refuse(CANT_TAKE_IT, field="service_id")
                    entry.service = None
            changed = {field for field, value in self.lockable(entry).items() if value != old_fields[field]}
            check_locks(old_locks, changed)
            held.mark(entry, changed)
            line = entry.service
            if is_new or "note" in data:
                # The form says so next to the note. A line it gets some other way never opens it up
                is_shared = self.has_lines and line and is_note_shared(line)
                entry.note_shared_with_id = line.budget.client_id if is_shared else None
            rest = check_room(entry, before, data) if self.has_lines else None
            if not is_new:
                self.hold(entry, before, changed)
            self.write(entry, is_new)
            is_other = record_entry(
                entry, old_values, actor=self.money.user, is_other_note=not is_new and "note" in changed
            )
            if rest:
                self.write(rest, is_new=True)
                record_entry(rest, None, actor=self.money.user)
            self.tell(entry, old_user, was, is_new, is_other)
            held.settle()
            if self.has_lines:
                budget_changed(*(one.budget_id for one in (old_line, line) if one))
                is_moved_off = (before[2], before[3]) != (entry.date, entry.service_id)
                if before[1] and (is_moved_off or not entry.billable_minutes):
                    time_taken_off([(old_line, before[2])])
        without_line = entry.minutes if line and entry.service is None else 0
        if rest:
            without_line = rest.minutes
        self.full_line = line if without_line else None
        return without_line

    def delete(self, entry):
        user = self.money.user
        with transaction.atomic():
            held = Held(self.workspace, [entry], [], by=user)
            if held:
                read_again(entry, held)
            if entry.service:
                still_takes_time(entry.service.budget_id)
            entry = lock_entry(entry)
            check_unlocked(entry, {"delete"}, user)
            record_activity(entry, "deleted", actor=user)
            tell_person(entry, "removed", actor=user)
            entry.delete()
            held.settle()
            budget_changed(entry.service and entry.service.budget_id)
            time_taken_off([(entry.service, entry.date)])

    @cached_property
    def workspace(self):
        return Workspace.objects.get(slug=self.picker.slug)

    def place(self, entry, data):
        """Where it belongs and whose it is. Answers whether it's in another project or on other work now."""
        money = self.money
        return place(
            entry,
            data,
            caller=money.user,
            slug=self.picker.slug,
            is_admin=money.is_admin,
            admin_of=self.admin_of,
            can_move=self.is_fix,
        )

    def write(self, entry, is_new):
        if is_new:
            # Someone else's id never overwrites what's there
            entry.save(force_insert=True, created_by_id=self.money.user.id)
        else:
            entry.save()

    def tell(self, entry, old_user, was, is_new, is_other):
        """One message for each thing that happened, to the person whose time it is or was."""
        actor = self.money.user
        if is_new or entry.user != old_user:
            tell_person(entry, "added", actor=actor)
            if not is_new:
                tell_person(entry, "removed", actor=actor, person=old_user, values=was)
        elif is_other:
            tell_person(entry, "changed", actor=actor)

    def hold(self, entry, before, changed):
        """Nobody changes or invoices it from here on. It may have gone out since the first look."""
        stored = lock_entry(entry)
        if self.what_counts(stored) != before:
            raise EntryMoved()
        if changed & COUNTS:
            check_locks(self.locks_on(stored), changed)

    def is_for_them(self, entry):
        """Whether the line it's on is still for this client and this project."""
        budget = entry.service.budget
        return budget.client_id == self.client_of(entry) and budget.project_id in (None, entry.project_id)

    def locks_on(self, entry):
        return all_locks([entry], self.money.user).get(entry.id, [])

    @staticmethod
    def lockable(entry):
        """The fields a lock can hold on to."""
        names = ("date", "minutes", "billable_minutes", "user_id", "service_id", "note")
        return {name: getattr(entry, name) for name in names}

    @staticmethod
    def what_counts(entry):
        return entry.minutes, entry.billable_minutes, entry.date, entry.service_id

    def billed(self, entry, data, old_minutes, old_billed):
        return billed_after(entry, data, old_minutes, old_billed, can_bill=self.can_bill(entry.project_id))

    def client_of(self, entry):
        if entry.issue:
            return self.picker.client_of(entry.issue)
        return self.picker.clients.client_id(None, entry.project_id)

    def chosen_line(self, entry, line_id, client_id, is_moved, is_elsewhere):
        """The line someone picked. An admin can also put time in a month of a retainer that's closed."""
        with_closed = self.money.is_admin
        if line_id is None:
            return None
        is_kept = entry.service_id == line_id and not is_elsewhere
        if is_kept and (not is_moved or takes(entry.service, entry.date, with_closed)):
            return entry.service
        if entry.issue:
            lines = self.picker.lines(entry.project_id, client_id, entry.date, with_closed)
        else:
            lines = self.picker.lines_without_item(entry.project_id, entry.date, with_closed)
        line = lines.filter(pk=line_id).first()
        if line is None:
            refuse(CANT_TAKE_IT, field="service_id")
        return line


def still_takes_time(budget_id):
    """Holds the budget until the time is saved, so nobody finishes it in the meantime. A deal that's reopened right
    now takes its budget back."""
    budgets = Budget.objects.select_for_update(no_key=True).filter(pk=budget_id, state=BudgetState.ACTIVE)
    return budgets.values_list("id").first() is not None


def read_again(entry, held):
    """The entry as it is now that its week is held. Someone may have approved, moved or deleted it meanwhile."""
    entry.refresh_from_db(from_queryset=TimeEntry.objects.select_related(*ENTRY_PARTS))
    if held.week(entry) is None:
        raise Conflict("Someone else just changed this. Reload the page and try again.", code="busy")


def is_note_shared(line):
    """Whether the client can read a note that's written on this line now."""
    budget = line.budget
    return bool(
        line.billing == Billing.HOURS and budget.client_sees != ClientSees.NOTHING and budget.notes_shared_since
    )


def entry_data(entry, client, can_edit, can_bill, worth, is_hidden=False, has_lines=True, lock=None, knows_name=True):
    """``is_hidden`` leaves out what the work was, for someone who isn't in its project. Without ``knows_name`` it's
    called what it was when the time was logged."""
    line = entry.service if has_lines else None
    is_open = entry.issue is not None and entry.issue.deleted_at is None
    data = {
        "id": str(entry.id),
        "issue_id": str(entry.issue_id) if is_open else None,
        "project_id": str(entry.project_id),
        "work_item": work_item_label(entry.issue) if is_open and knows_name else entry.work_item,
        "client_id": str(client.id) if client else None,
        "user_id": str(entry.user_id),
        "user_name": person_name(entry.user),
        "user_avatar": entry.user.avatar_url,
        "date": entry.date,
        "minutes": entry.minutes,
        "note": entry.note,
        "is_billable": entry.is_billable,
        "billable_minutes": entry.billable_minutes,
        "billed_minutes": billed_minutes(entry, client),
        "service_id": str(line.id) if line else None,
        "line_name": line.name if line else None,
        "budget_id": str(line.budget_id) if line else None,
        "budget_name": line.budget.name if line else None,
        "approval": entry.approval,
        # What has to change is between the person and who approves
        "sent_back_note": entry.sent_back_note if can_edit else "",
        "added_by": person_name(entry.created_by)
        if entry.created_by and entry.created_by_id != entry.user_id
        else None,
        # Why its hours stay as they are
        "locked": lock_data(lock),
        "can_edit": can_edit,
        "can_bill": can_edit and can_bill,
        "is_hidden": is_hidden,
        # Only for people who may see money
        **({"worth": worth_data(*worth) if worth else None} if worth is not False else {}),
    }
    hidden = {"work_item": "", "note": "", "sent_back_note": "", "issue_id": None, "project_id": None}
    return {**data, **hidden} if is_hidden else data


def worth_data(currency, amount):
    return {"currency": currency, "amount": str(amount)}


def entries_data(entries, clients, user, slug, worths=None):
    """``worths`` are the amounts by entry id, for someone who may see them."""
    entries = list(entries.select_related("issue__project", "user", "created_by", "approved_by", "service__budget"))
    editable_ids = set(
        editable_entries(user, slug).filter(id__in=[entry.id for entry in entries]).values_list("id", flat=True)
    )
    saver, locks = EntrySaver(user, slug), locks_for(entries, user)
    projects = None if saver.money.is_admin else team_project_ids(user, slug)
    return [
        entry_data(
            entry,
            clients.companies.get(clients.client_id(entry.item_client_id, entry.project_id)),
            entry.id in editable_ids,
            saver.can_bill(entry.project_id),
            False if worths is None else worths.get(entry.id),
            is_hidden=projects is not None and entry.project_id not in projects,
            has_lines=saver.has_lines,
            lock=locks.get(entry.id),
        )
        for entry in entries
    ]


def worths_for(user, slug, entries, clients, today):
    """What these entries are worth, or None for someone who sees no amounts."""
    return entry_worths(entries, clients, today) if Money(user, slug).sees_all else None


def work_item_time(issue, user, slug, today):
    clients = ProjectClients(slug)
    client = work_item_client(issue, clients)
    entries = entries_with_client(slug).filter(issue=issue)
    return {
        # Without a client there is nobody to bill
        "client_name": client.name if client else None,
        "minutes": entries.aggregate(total=Sum("minutes"))["total"] or 0,
        "entries": entries_data(entries, clients, user, slug, worths_for(user, slug, entries, clients, today)),
    }


class WorkItemTimeEndpoint(NeedsModule, BaseAPIView):
    module = "time"

    @allow_permission(TEAM)
    def get(self, request, slug, project_id, issue_id):
        issue = Issue.objects.get(pk=issue_id, project_id=project_id, workspace__slug=slug)
        return Response(work_item_time(issue, request.user, slug, DaySerializer.read(request)))

    @allow_permission(TEAM)
    def post(self, request, slug, project_id, issue_id):
        issue = Issue.objects.select_related("project").get(pk=issue_id, project_id=project_id, workspace__slug=slug)
        serializer = EntrySerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        today = DaySerializer.read(request)
        # The address says which work it's for
        data = {key: value for key, value in serializer.validated_data.items() if key not in ("project_id", "issue_id")}
        entry = TimeEntry(issue=issue, project=issue.project, work_item=work_item_label(issue), user=request.user)
        EntrySaver(request.user, slug).save(entry, data)
        return Response(work_item_time(issue, request.user, slug, today), status=status.HTTP_201_CREATED)


class WorkItemLineEndpoint(NeedsModule, BaseAPIView):
    """The line of a budget a work item belongs to, and the lines its time can go on."""

    module = "budgets"

    def get_issue(self, slug, project_id, issue_id):
        return Issue.objects.get(pk=issue_id, project_id=project_id, workspace__slug=slug)

    def respond(self, slug, issue, day=None):
        picker = LinePicker(slug)
        client_id = picker.client_of(issue)
        if day and day <= latest_date():
            # Saving would do it too, so the form shows the line the time lands on
            open_for(slug, issue.project_id, client_id, day)
        is_admin = is_workspace_admin(self.request.user, slug)
        lines = list(picker.lines(issue.project_id, client_id, day, with_closed=is_admin))
        own, source = picker.set_line(issue)
        months, left = self.months_and_left(lines, day or timezone.now().date())
        picked = picker.pick(issue, self.request.user, day) if day else None
        return Response(
            {
                "line": {
                    "id": str(own.id),
                    "name": own.name,
                    "budget_name": own.budget.name,
                    # It follows its parent
                    "is_inherited": source.id != issue.id,
                }
                if own
                else None,
                # Where time on this day goes when nobody chooses
                "picked_id": str(picked.id) if picked else None,
                "can_bill": EntrySaver(self.request.user, slug).can_bill(issue.project_id),
                "lines": [self.row(line, months, left) for line in lines],
            }
        )

    @staticmethod
    def row(line, months, left):
        return {
            "id": str(line.id),
            "name": line.name,
            "budget_id": str(line.budget_id),
            "budget_name": line.budget.name,
            "budget_number": line.budget.number,
            # In a retainer, of the month this day is in
            "left_minutes": left.get(line.id),
            "period": months.get(line.budget_id),
            "when_used_up": line.when_used_up,
            # The client can read the note
            "shares_notes": is_note_shared(line),
        }

    @staticmethod
    def months_and_left(lines, day):
        """The month of each retainer that this day is in, and the minutes left on each line."""
        budgets = {line.budget_id: line.budget for line in lines}.values()
        retainers = [budget for budget in budgets if budget.kind == BudgetKind.RETAINER]
        shown = list(budget_sums([budget for budget in budgets if budget not in retainers], day).values())
        months = {}
        for budget_id, periods in (retainer_periods(retainers, day) if retainers else {}).items():
            for sums in periods:
                period = sums.period
                if period.starts_on <= day <= period.ends_on:
                    dates = {"starts_on": period.starts_on, "ends_on": period.ends_on}
                    months[budget_id] = {**dates, "every": sums.budget.every}
                    shown.append(sums)
        return months, {line.line.id: line.left_minutes for sums in shown for line in sums.lines}

    @allow_permission(TEAM)
    def get(self, request, slug, project_id, issue_id):
        serializer = LineQuerySerializer(data=request.query_params)
        serializer.is_valid(raise_exception=True)
        return self.respond(slug, self.get_issue(slug, project_id, issue_id), serializer.validated_data.get("date"))

    @allow_permission(TEAM)
    def put(self, request, slug, project_id, issue_id):
        """Give the work item a line, or take it away. Time that was logged before stays where it is."""
        issue = self.get_issue(slug, project_id, issue_id)
        serializer = ChooseLineSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        line_id = serializer.validated_data["service_id"]
        if line_id is None:
            forget_line(WorkItemService.objects.filter(issue=issue))
        else:
            line = LinePicker(slug).lines_for(issue).filter(pk=line_id).first()
            if line is None:
                refuse("Pick a line that's open and for the same client.", field="service_id")
            WorkItemService.objects.update_or_create(
                issue=issue, defaults={"service": line, "project_id": issue.project_id}
            )
        return self.respond(slug, issue)


class TimeEntryEndpoint(NeedsModule, BaseAPIView):
    module = "time"

    @allow_permission(TEAM, level="WORKSPACE")
    def patch(self, request, slug, entry_id):
        entry = editable_entries(request.user, slug).select_related(*ENTRY_PARTS).filter(pk=entry_id).first()
        is_fix = entry is None
        if is_fix:
            entry = self.waiting_for(request.user, slug, entry_id)
        serializer = EntrySerializer(data=request.data, partial=True)
        serializer.is_valid(raise_exception=True)
        if is_fix and set(serializer.validated_data) - FIXES:
            self.refuse_hours(entry)
        EntrySaver(request.user, slug, is_fix=is_fix).save(entry, serializer.validated_data)
        return Response(status=status.HTTP_204_NO_CONTENT)

    @allow_permission(TEAM, level="WORKSPACE")
    def delete(self, request, slug, entry_id):
        entry = editable_entries(request.user, slug).select_related(*ENTRY_PARTS).filter(pk=entry_id).first()
        if entry is None:
            self.refuse_hours(self.waiting_for(request.user, slug, entry_id))
        EntrySaver(request.user, slug).delete(entry)
        return Response(status=status.HTTP_204_NO_CONTENT)

    @staticmethod
    def waiting_for(user, slug, entry_id):
        """Hours that wait for this person's yes, of someone they manage. Anything else isn't there for them."""
        waiting = TimeEntry.objects.filter(
            workspace__slug=slug, project__deleted_at__isnull=True, approval=EntryApproval.WAITING
        )
        entry = waiting.select_related(*ENTRY_PARTS).get(pk=entry_id)
        if not Approvers(slug).manages(user, entry.user_id):
            raise TimeEntry.DoesNotExist
        return entry

    @staticmethod
    def refuse_hours(entry):
        name = entry.user.first_name or person_name(entry.user)
        raise PermissionDenied(f"Send it back, so {name} can change the hours.")


class TimeReportBaseView(NeedsModule, BaseAPIView):
    module = "time"

    def report(self, slug):
        """The asked days, limited to what the caller may see: admins everything, others the projects they work in."""
        serializer = ReportSerializer(data=self.request.query_params)
        serializer.is_valid(raise_exception=True)
        query = serializer.validated_data
        entries = entries_with_client(slug).filter(date__gte=query["start"], date__lte=query["end"])
        is_admin = is_workspace_admin(self.request.user, slug)
        projects = None if is_admin else team_project_ids(self.request.user, slug)
        if projects is not None:
            entries = entries.filter(project_id__in=projects)
        return query, entries, projects


class TimeReportEndpoint(TimeReportBaseView):
    @allow_permission(TEAM, level="WORKSPACE")
    def get(self, request, slug):
        """Totals per client, person and project. The page adds them up the way someone wants to see them."""
        _, entries, projects = self.report(slug)
        is_admin = projects is None
        clients = ProjectClients(slug)
        worths = self.worths(slug, entries, clients)
        totals = {}
        rows = (
            entries.order_by()
            .values("item_client_id", "project_id", "user_id")
            .annotate(total=Sum("minutes"), billable=Sum("billable_minutes", filter=IS_BILLED))
        )
        for row in rows:
            client_id = clients.client_id(row["item_client_id"], row["project_id"])
            total = totals.setdefault((client_id, row["project_id"], row["user_id"]), [0, 0])
            total[0] += row["total"]
            total[1] += (row["billable"] or 0) if client_id else 0

        people = User.objects.filter(id__in={user_id for _, _, user_id in totals})
        names = Project.objects.filter(id__in={project_id for _, project_id, _ in totals}).values_list("id", "name")
        return Response(
            {
                # Whether the list says how far each entry is
                "asks_approval": approval_is_on(Workspace.objects.get(slug=slug).id),
                "rows": [
                    {
                        "client_id": str(client_id) if client_id else None,
                        "project_id": str(project_id),
                        "user_id": str(user_id),
                        "minutes": minutes,
                        "billable_minutes": billable,
                        # Only for people who may see money. Each currency on its own
                        **(
                            {"worth": [worth_data(*pair) for pair in worths.get(key, {}).items()]}
                            if worths is not None
                            else {}
                        ),
                    }
                    for key, (minutes, billable) in totals.items()
                    for client_id, project_id, user_id in [key]
                ],
                "clients": [
                    {
                        "id": str(client.id),
                        "name": client.name,
                        "currency": client.pays_in,
                        # Someone who sees only part of a client's work would read this wrong
                        "monthly_hours": client.monthly_hours
                        if is_admin or clients.projects_of[client.id] <= projects
                        else None,
                    }
                    for client in clients.companies.values()
                ],
                "people": [
                    {"id": str(user.id), "name": person_name(user), "avatar_url": user.avatar_url} for user in people
                ],
                "projects": [{"id": str(project_id), "name": name} for project_id, name in names],
            }
        )

    def worths(self, slug, entries, clients):
        """What the time is worth per client, project and person, in each currency."""
        worths = worths_for(self.request.user, slug, entries, clients, DaySerializer.read(self.request))
        if worths is None:
            return None
        totals = defaultdict(lambda: defaultdict(Decimal))
        for entry_id, item_client_id, project_id, user_id in entries.values_list(
            "id", "item_client_id", "project_id", "user_id"
        ):
            currency, amount = worths.get(entry_id, ("", 0))
            if amount:
                totals[(clients.client_id(item_client_id, project_id), project_id, user_id)][currency] += amount
        return totals


class NewEntrySerializer(EntrySerializer):
    id = serializers.UUIDField(required=False)


def make_entry(user, slug, data, entry_id=None, source=EntrySource.TYPED):
    """Save new time once per id. Answers the id, and whether it's new."""
    entry_id = entry_id or data.get("id") or uuid4()
    try:
        with transaction.atomic():
            if not TimeEntry.all_objects.filter(pk=entry_id).exists():
                EntrySaver(user, slug).save(TimeEntry(id=entry_id, user=user, source=source), data)
                return entry_id, True
    except IntegrityError:
        # Sent twice at the same moment
        if not TimeEntry.all_objects.filter(pk=entry_id).exists():
            raise
    if not TimeEntry.objects.filter(pk=entry_id, workspace__slug=slug, created_by=user).exists():
        raise Conflict("These hours can't be saved this way. Reload the page and try again.")
    return entry_id, False


def saved_entry(entry_id, user, slug, today):
    entries, clients = entries_with_client(slug).filter(pk=entry_id), ProjectClients(slug)
    return entries_data(entries, clients, user, slug, worths_for(user, slug, entries, clients, today))[0]


class TimeEntriesEndpoint(TimeReportBaseView):
    @allow_permission(TEAM, level="WORKSPACE")
    def get(self, request, slug):
        query, entries, _ = self.report(slug)
        clients = ProjectClients(slug)
        if "client" in query:
            entries = clients.filter(entries, query["client"])
        entries = entries.order_by("-date", "-created_at", "id")
        if "only" in query:
            # To change them all at once, so without the ones that aren't theirs to change
            entries = entries.filter(id__in=editable_entries(request.user, slug).values("id"))
            return Response({"ids": list(entries.values_list("id", flat=True)[:MAX_PAGE]), "total": entries.count()})
        page = entries[query["offset"] : query["offset"] + query["limit"]]
        worths = worths_for(request.user, slug, entries, clients, DaySerializer.read(request))
        return Response({"total": entries.count(), "entries": entries_data(page, clients, request.user, slug, worths)})

    @allow_permission(TEAM, level="WORKSPACE")
    def post(self, request, slug):
        """Log time, with or without a work item, for yourself or for someone else.

        The browser makes the id. When an answer gets lost and it asks again, the time is there once.
        """
        serializer = NewEntrySerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        entry_id, is_new = make_entry(request.user, slug, serializer.validated_data)
        return Response(
            saved_entry(entry_id, request.user, slug, DaySerializer.read(request)),
            status=status.HTTP_201_CREATED if is_new else status.HTTP_200_OK,
        )


def timer_data(timer):
    issue, project = timer.issue, timer.project
    clients = ProjectClients(timer.workspace.slug)
    if issue:
        client = work_item_client(issue, clients)
    else:
        client = clients.companies.get(clients.client_id(None, timer.project_id))
    return {
        "issue_id": str(issue.id) if issue else None,
        "project_id": str(project.id) if project else None,
        "project_name": project.name if project else None,
        "key": f"{project.identifier}-{issue.sequence_id}" if issue else None,
        "name": issue.name if issue else None,
        "client_name": client.name if client else None,
        "note": timer.note,
        "seconds": timer.total_seconds,
        # Enough to work out the time again when it really stopped earlier
        "seconds_before": timer.seconds,
        "running_since": timer.running_since,
        "is_running": timer.running_since is not None,
        "started_at": timer.created_at,
    }


def save_timer(timer, slug, **data):
    """Turn a timer into time. Answers the minutes that ended up without a line because it was full, and its name."""
    entry = TimeEntry(
        issue=timer.issue,
        project=timer.project,
        work_item=work_item_label(timer.issue) if timer.issue else "",
        user=timer.user,
        note=timer.note,
        source=EntrySource.TIMER,
    )
    saver = EntrySaver(timer.user, slug)
    without_line = saver.save(entry, data)
    timer.delete()
    return without_line, saver.full_line.name if saver.full_line else None


def finish_later(timer, minutes, day, note=None):
    """Stop a timer without saying what it was for."""
    timer.seconds, timer.running_since = minutes * 60, None
    timer.stopped_at, timer.day = timezone.now(), day
    timer.note = timer.note if note is None else note
    timer.save()


def choose_work(timer, data, slug):
    """Put a timer on a work item, on a project or on nothing yet. Only on work this person is on the team of."""
    if not {"issue_id", "project_id"} & set(data):
        return
    issue_id, project_id, old_project_id = data.get("issue_id"), data.get("project_id"), timer.project_id
    projects = Project.objects.filter(workspace__slug=slug, id__in=team_project_ids(timer.user, slug))
    if project_id:
        projects = projects.filter(id=project_id)
    if issue_id:
        timer.issue = Issue.objects.select_related("project").get(pk=issue_id, project__in=projects)
        timer.project = timer.issue.project
    elif project_id or "project_id" in data:
        timer.project = projects.get() if project_id else None
        if "issue_id" in data or timer.project_id != old_project_id:
            timer.issue = None
    else:
        timer.issue = None
    if timer.project and timer.project.archived_at and timer.project_id != old_project_id:
        refuse(CLOSED_PROJECT, field="project_id")


class TimerEndpoint(NeedsModule, BaseAPIView):
    """The caller's own timer."""

    module = "time"

    def timers(self, slug):
        return (
            running_timers(self.request.user, slug)
            .filter(Q(issue__isnull=True) | Q(issue__deleted_at__isnull=True))
            .filter(Q(project__isnull=True) | Q(project__deleted_at__isnull=True))
            .select_related("issue__project", "project", "user", "workspace")
        )

    @allow_permission(TEAM, level="WORKSPACE")
    def get(self, request, slug):
        timer = self.timers(slug).first()
        return Response({"timer": timer_data(timer) if timer else None})

    @allow_permission(TEAM, level="WORKSPACE")
    def post(self, request, slug):
        serializer = StartTimerSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        data = serializer.validated_data
        timer = Timer(
            workspace=Workspace.objects.get(slug=slug),
            user=request.user,
            note=data.get("note", ""),
            running_since=timezone.now(),
        )
        choose_work(timer, data, slug)
        minutes, without_line, full_line, is_to_finish = 0, 0, None, False
        try:
            with transaction.atomic():
                current = self.timers(slug).select_for_update(of=("self",)).first()
                if current and current.issue_id and current.issue_id == timer.issue_id:
                    return Response({"timer": timer_data(current)})
                if current and not data["save_current"]:
                    return Response(
                        {"error": "You already have a timer going.", "timer": timer_data(current)},
                        status=status.HTTP_409_CONFLICT,
                    )
                if current:
                    minutes = max(1, round(current.total_seconds / 60))
                    if minutes > MAX_MINUTES:
                        return Response(
                            {"error": "Your timer ran for more than a day. Stop it first, so you can fix the hours."},
                            status=status.HTTP_400_BAD_REQUEST,
                        )
                    day = data.get("date") or timezone.now().date()
                    is_to_finish = current.project is None
                    if is_to_finish:
                        finish_later(current, minutes, day)
                    else:
                        # Someone who starts the next timer isn't asked about the last one. What doesn't fit has no line
                        without_line, full_line = save_timer(current, slug, minutes=minutes, date=day, split=True)
                # A timer can be left behind by a deleted work item
                running_timers(request.user, slug).delete()
                timer.save()
        except IntegrityError:
            # Started twice at the same moment
            timer = self.timers(slug).get()
        answer = {
            "timer": timer_data(timer),
            "saved_without_line_minutes": without_line,
            # What did fit, and where
            "full_line": {"name": full_line, "minutes": minutes - without_line} if full_line else None,
            # The last one had no project, so it waits under To finish
            "is_to_finish": is_to_finish,
        }
        return Response(answer, status=status.HTTP_201_CREATED)

    @allow_permission(TEAM, level="WORKSPACE")
    def patch(self, request, slug):
        """Pause or resume, or say what it's for."""
        serializer = TimerSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        data = serializer.validated_data
        with transaction.atomic():
            timer = self.timers(slug).select_for_update(of=("self",)).get()
            choose_work(timer, data, slug)
            timer.note = data.get("note", timer.note)
            if data.get("is_running"):
                timer.running_since = timer.running_since or timezone.now()
            elif "is_running" in data:
                # After a pause it's a new stretch, and its owner can hear about that one too
                timer.seconds, timer.running_since, timer.reminded_at = timer.total_seconds, None, None
            timer.save()
        return Response({"timer": timer_data(timer)})

    @allow_permission(TEAM, level="WORKSPACE")
    def delete(self, request, slug):
        """Stop without saving."""
        running_timers(request.user, slug).delete()
        return Response(status=status.HTTP_204_NO_CONTENT)


class StopTimerEndpoint(TimerEndpoint):
    http_method_names = ["post", "options"]

    @allow_permission(TEAM, level="WORKSPACE")
    def post(self, request, slug):
        """Stop and save the time, with any changes the person made to it. Or keep it for later."""
        serializer = StopTimerSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        data = serializer.validated_data
        with transaction.atomic():
            timer = self.timers(slug).select_for_update(of=("self",)).get()
            if data.pop("later"):
                choose_work(timer, data, slug)
                finish_later(timer, data["minutes"], data["date"], data.get("note"))
            else:
                save_timer(timer, slug, **data)
        return Response(status=status.HTTP_204_NO_CONTENT)
