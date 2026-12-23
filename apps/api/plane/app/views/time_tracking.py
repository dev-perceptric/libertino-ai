# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Time tracking: the timer, the time on a work item and the workspace's time report."""

# Python imports
from collections import defaultdict
from decimal import Decimal

# Django imports
from django.db import IntegrityError, transaction
from django.db.models import Q, Sum
from django.utils import timezone

# Third party imports
from rest_framework import serializers, status
from rest_framework.exceptions import APIException, PermissionDenied
from rest_framework.response import Response

# Module imports
from plane.app.permissions import ROLE, allow_permission
from plane.app.views.base import BaseAPIView
from plane.db.models import (
    Billing,
    BudgetKind,
    BudgetPeriod,
    BudgetState,
    ClientSees,
    Issue,
    PeriodState,
    Project,
    TimeEntry,
    Timer,
    User,
    WorkItemService,
)
from plane.utils.automations.parts.time import time_logged
from plane.utils.budget import budget_sums, entry_worths
from plane.utils.budget_limits import budget_changed, check_room
from plane.utils.budget_lines import LinePicker, takes
from plane.utils.budget_periods import at_the_start, open_for, period_name, retainer_periods
from plane.utils.client_portal import person_name
from plane.utils.invoice_locks import check_not_invoiced, invoiced_on
from plane.utils.modules import NeedsModule, module_on
from plane.utils.money import Money
from plane.utils.time_tracking import (
    IS_BILLED,
    MAX_MINUTES,
    ProjectClients,
    admin_project_ids,
    entries_with_client,
    is_workspace_admin,
    latest_date,
    team_project_ids,
    work_item_client,
    work_item_label,
)

TEAM = [ROLE.ADMIN, ROLE.MEMBER]
MAX_PAGE = 1000


class EntrySerializer(serializers.Serializer):
    minutes = serializers.IntegerField(min_value=1, max_value=MAX_MINUTES)
    date = serializers.DateField()
    note = serializers.CharField(max_length=500, allow_blank=True, required=False)
    is_billable = serializers.BooleanField(required=False)
    # What the client is billed. Left out: the same as the minutes
    billable_minutes = serializers.IntegerField(min_value=0, max_value=MAX_MINUTES, required=False)
    # The line of a budget. Left out: the app picks one. Empty: no line
    service_id = serializers.UUIDField(required=False, allow_null=True)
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

    def validate_client(self, value):
        return None if value == "none" else serializers.UUIDField().to_internal_value(value)


class LineQuerySerializer(serializers.Serializer):
    # Left out: every line that takes time, whatever the day
    date = serializers.DateField(required=False)


class ChooseLineSerializer(serializers.Serializer):
    # Empty: no line
    service_id = serializers.UUIDField(allow_null=True)


class StartTimerSerializer(serializers.Serializer):
    issue_id = serializers.UUIDField()
    project_id = serializers.UUIDField()
    # Save the timer that is already going, then start this one
    save_current = serializers.BooleanField(default=False)
    # Today for the person, for the time that gets saved
    date = serializers.DateField(required=False)


def refuse(message, **extra):
    raise serializers.ValidationError({"error": message, **extra})


def editable_entries(user, slug):
    """Entries this person can change: their own, and everyone's where they are an admin."""
    entries = TimeEntry.objects.filter(workspace__slug=slug)
    if is_workspace_admin(user, slug):
        return entries
    return entries.filter(
        Q(user=user, project_id__in=team_project_ids(user, slug)) | Q(project_id__in=admin_project_ids(user, slug))
    )


class EntryMoved(APIException):
    """Someone changed this entry between looking at it and saving it."""

    status_code = status.HTTP_409_CONFLICT

    def __init__(self):
        self.detail = {"code": "changed", "error": "Someone changed these hours just now. Look again."}


def lock_entry(entry):
    """The entry as it is now. Nobody changes or invoices it until this is saved."""
    entries = TimeEntry.objects.select_for_update(no_key=True, of=("self",)).select_related("service__budget")
    return entries.get(pk=entry.pk)


class EntrySaver:
    """Fills in an entry: the line it lands on and what the client is billed."""

    def __init__(self, user, slug):
        self.money = Money(user, slug)
        self.picker = LinePicker(slug)
        # Without budgets nobody sees lines, so time gets none and keeps the one it has
        self.has_lines = module_on(slug, "budgets")
        self.admin_of = admin_project_ids(user, slug)

    def can_bill(self, project_id):
        """Whether this person can bill other hours than were worked."""
        return self.money.sees_some or project_id in self.admin_of

    def save(self, entry, data):
        """Save new or changed time. It takes turns with others in the order budget, line, entry.

        Answers the minutes that ended up without a line because their line was full.
        """
        try:
            return self._save(entry, data)
        except EntryMoved:
            # What was checked was about the old numbers, so all of it starts again
            entry = TimeEntry.objects.select_related("issue", "user", "service__budget").get(pk=entry.pk)
            return self._save(entry, data)

    def _save(self, entry, data):
        with transaction.atomic():
            is_new = entry._state.adding
            before, old_line, old_date = self.what_counts(entry), entry.service, entry.date
            for field in ("minutes", "date", "note"):
                setattr(entry, field, data.get(field, getattr(entry, field)))
            entry.billable_minutes = self.billed(entry, data, *before[:2])
            entry.is_billable = entry.billable_minutes > 0
            is_moved = is_new or entry.date != old_date
            if self.has_lines and (is_moved or "service_id" in data):
                client_id = self.client_of(entry)
                open_for(self.picker.slug, entry.project_id, client_id, entry.date)
                if "service_id" in data:
                    entry.service = self.chosen_line(entry, data["service_id"], client_id, is_moved)
                elif is_new or (entry.service and not takes(entry.service, entry.date)):
                    entry.service = self.picker.pick(entry.issue, entry.user, entry.date) if entry.issue else None
            if not is_new and self.what_counts(entry) != before:
                check_can_change(old_line, old_date, self.money.user)
            line = entry.service
            rest = check_room(entry, before, data) if self.has_lines else None
            if not is_new:
                stored = lock_entry(entry)
                if self.what_counts(stored) != before:
                    raise EntryMoved()
                if self.what_counts(entry) != before:
                    check_not_invoiced([stored], self.money)
            entry.save()
            if rest:
                rest.save()
            for new in [*([entry] if is_new else []), *([rest] if rest else [])]:
                time_logged(new, self.money.user)
            if self.has_lines:
                budget_changed(*(one.budget_id for one in (old_line, line) if one))
        if rest:
            return rest.minutes
        return entry.minutes if line and entry.service is None else 0

    @staticmethod
    def what_counts(entry):
        return entry.minutes, entry.billable_minutes, entry.date, entry.service_id

    def billed(self, entry, data, old_minutes, old_billed):
        """The same as the hours worked, until someone who may changes it."""
        is_custom = old_billed is not None and old_billed not in (0, old_minutes)
        billed = old_billed if is_custom or old_billed == 0 else entry.minutes
        if data.get("is_billable") and not billed:
            billed = entry.minutes
        billed = data.get("billable_minutes", billed)
        if data.get("is_billable") is False:
            billed = 0
        is_choice = billed not in (0, entry.minutes) or is_custom
        if is_choice and billed != old_billed and not self.can_bill(entry.project_id):
            raise PermissionDenied("Ask an admin to change the billed hours.")
        return billed

    def client_of(self, entry):
        if entry.issue:
            return self.picker.client_of(entry.issue)
        return self.picker.clients.client_id(None, entry.project_id)

    def chosen_line(self, entry, line_id, client_id, is_moved):
        """The line someone picked. An admin can also put time in a month of a retainer that's closed."""
        with_closed = self.money.is_admin
        if line_id is None:
            return None
        if entry.service_id == line_id and (not is_moved or takes(entry.service, entry.date, with_closed)):
            return entry.service
        lines = self.picker.lines(entry.project_id, client_id, entry.date, with_closed)
        line = lines.filter(pk=line_id).first()
        if line is None:
            refuse(
                "This line can't take this time. Pick another line, or save the time without one.", field="service_id"
            )
        return line


def check_can_change(line, day, user):
    """Whether time that's on this line and day can still change. Ask it about how the entry was before."""
    if line is None:
        return
    budget = line.budget
    if budget.state == BudgetState.FINISHED:
        refuse("This budget is finished, so its hours stay as they are. Reopen the budget to change them.")
    if budget.kind != BudgetKind.RETAINER:
        return
    closed = BudgetPeriod.objects.filter(
        budget=budget, starts_on__lte=day, ends_on__gte=day, state=PeriodState.CLOSED
    ).first()
    if closed and not is_workspace_admin(user, budget.workspace.slug):
        name = at_the_start(period_name(closed.starts_on, budget.every))
        refuse(f"{name} is closed, so its hours stay as they are. Ask an admin to change them.")


def shares_notes(budget):
    return budget.client_sees != ClientSees.NOTHING and budget.notes_shared_since is not None


def billed_minutes(entry, client):
    """What the client is billed. Nothing without a client, or for work that's included in a budget."""
    is_included = entry.service is not None and entry.service.billing == Billing.NOT_BILLED
    return 0 if client is None or is_included else entry.billable_minutes


def entry_data(entry, client, can_edit, can_bill, worth, is_hidden=False, has_lines=True, invoice=None):
    """``is_hidden`` leaves out what the work was, for someone who isn't in its project."""
    line = entry.service if has_lines else None
    is_open = entry.issue is not None and entry.issue.deleted_at is None
    data = {
        "id": str(entry.id),
        "issue_id": str(entry.issue_id) if is_open else None,
        "project_id": str(entry.project_id),
        "work_item": work_item_label(entry.issue) if is_open else entry.work_item,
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
        "can_edit": can_edit,
        "can_bill": can_edit and can_bill,
        "is_hidden": is_hidden,
        # Only its note can still change
        "is_invoiced": invoice is not None,
        # Only for people who may see money
        **(
            {"worth": worth_data(*worth) if worth else None, "invoice": invoice_ref(invoice)}
            if worth is not False
            else {}
        ),
    }
    return {**data, "work_item": "", "note": "", "issue_id": None, "project_id": None} if is_hidden else data


def invoice_ref(invoice):
    return {"id": str(invoice.id), "number": invoice.number} if invoice else None


def worth_data(currency, amount):
    return {"currency": currency, "amount": str(amount)}


def entries_data(entries, clients, user, slug, worths=None):
    """``worths`` are the amounts by entry id, for someone who may see them."""
    entries = list(entries.select_related("issue__project", "user", "service__budget"))
    editable_ids = set(
        editable_entries(user, slug).filter(id__in=[entry.id for entry in entries]).values_list("id", flat=True)
    )
    saver = EntrySaver(user, slug)
    projects = None if saver.money.is_admin else team_project_ids(user, slug)
    invoices = invoiced_on(entries)
    return [
        entry_data(
            entry,
            clients.companies.get(clients.client_id(entry.item_client_id, entry.project_id)),
            entry.id in editable_ids,
            saver.can_bill(entry.project_id),
            False if worths is None else worths.get(entry.id),
            is_hidden=projects is not None and entry.project_id not in projects,
            has_lines=saver.has_lines,
            invoice=invoices.get(entry.id),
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
        add_time(issue, request.user, slug, serializer.validated_data)
        return Response(work_item_time(issue, request.user, slug, today), status=status.HTTP_201_CREATED)


def add_time(issue, user, slug, data):
    """Answers the minutes that ended up without a line because it was full."""
    entry = TimeEntry(issue=issue, project=issue.project, work_item=work_item_label(issue), user=user)
    return EntrySaver(user, slug).save(entry, data)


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
                "lines": [
                    {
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
                        "shares_notes": line.billing == Billing.HOURS and shares_notes(line.budget),
                    }
                    for line in lines
                ],
            }
        )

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
            WorkItemService.objects.filter(issue=issue).delete()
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
        entries = editable_entries(request.user, slug).select_related("issue", "user", "service__budget")
        entry = entries.get(pk=entry_id)
        serializer = EntrySerializer(data=request.data, partial=True)
        serializer.is_valid(raise_exception=True)
        EntrySaver(request.user, slug).save(entry, serializer.validated_data)
        return Response(status=status.HTTP_204_NO_CONTENT)

    @allow_permission(TEAM, level="WORKSPACE")
    def delete(self, request, slug, entry_id):
        entry = editable_entries(request.user, slug).get(pk=entry_id)
        with transaction.atomic():
            entry = lock_entry(entry)
            check_can_change(entry.service, entry.date, request.user)
            check_not_invoiced([entry], Money(request.user, slug))
            entry.delete()
            budget_changed(entry.service and entry.service.budget_id)
        return Response(status=status.HTTP_204_NO_CONTENT)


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


class TimeEntriesEndpoint(TimeReportBaseView):
    @allow_permission(TEAM, level="WORKSPACE")
    def get(self, request, slug):
        query, entries, _ = self.report(slug)
        clients = ProjectClients(slug)
        if "client" in query:
            entries = clients.filter(entries, query["client"])
        page = entries.order_by("-date", "-created_at", "id")[query["offset"] : query["offset"] + query["limit"]]
        worths = worths_for(request.user, slug, entries, clients, DaySerializer.read(request))
        return Response({"total": entries.count(), "entries": entries_data(page, clients, request.user, slug, worths)})


def timer_data(timer):
    client = work_item_client(timer.issue, ProjectClients(timer.issue.workspace.slug))
    return {
        "issue_id": str(timer.issue_id),
        "project_id": str(timer.project_id),
        "key": f"{timer.project.identifier}-{timer.issue.sequence_id}",
        "name": timer.issue.name,
        "client_name": client.name if client else None,
        "seconds": timer.total_seconds,
        "is_running": timer.running_since is not None,
        "started_at": timer.created_at,
    }


def save_timer(timer, slug, **data):
    without_line = add_time(timer.issue, timer.user, slug, data)
    timer.delete()
    return without_line


class TimerEndpoint(NeedsModule, BaseAPIView):
    """The caller's own timer."""

    module = "time"

    def timers(self, slug):
        return Timer.objects.filter(
            workspace__slug=slug,
            user=self.request.user,
            issue__deleted_at__isnull=True,
            project__deleted_at__isnull=True,
        ).select_related("issue__workspace", "issue__project", "project", "user")

    @allow_permission(TEAM, level="WORKSPACE")
    def get(self, request, slug):
        timer = self.timers(slug).first()
        return Response({"timer": timer_data(timer) if timer else None})

    @allow_permission(TEAM, level="WORKSPACE")
    def post(self, request, slug):
        serializer = StartTimerSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        data = serializer.validated_data
        issue = Issue.objects.get(
            pk=data["issue_id"],
            project_id__in=team_project_ids(request.user, slug) & {data["project_id"]},
            workspace__slug=slug,
        )
        without_line = 0
        try:
            with transaction.atomic():
                current = self.timers(slug).select_for_update(of=("self",)).first()
                if current and current.issue_id == issue.id:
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
                    # Someone who starts the next timer isn't asked about the last one. What doesn't fit has no line
                    without_line = save_timer(current, slug, minutes=minutes, date=day, split=True)
                # A timer can be left behind by a deleted work item
                Timer.objects.filter(workspace__slug=slug, user=request.user).delete()
                timer = Timer.objects.create(
                    issue=issue, project=issue.project, user=request.user, running_since=timezone.now()
                )
        except IntegrityError:
            # Started twice at the same moment
            timer = self.timers(slug).get()
        answer = {"timer": timer_data(timer), "saved_without_line_minutes": without_line}
        return Response(answer, status=status.HTTP_201_CREATED)

    @allow_permission(TEAM, level="WORKSPACE")
    def patch(self, request, slug):
        """Pause or resume."""
        with transaction.atomic():
            timer = self.timers(slug).select_for_update(of=("self",)).get()
            if request.data.get("is_running"):
                timer.running_since = timer.running_since or timezone.now()
            else:
                timer.seconds, timer.running_since = timer.total_seconds, None
            timer.save()
        return Response({"timer": timer_data(timer)})

    @allow_permission(TEAM, level="WORKSPACE")
    def delete(self, request, slug):
        """Stop without saving."""
        Timer.objects.filter(workspace__slug=slug, user=request.user).delete()
        return Response(status=status.HTTP_204_NO_CONTENT)


class StopTimerEndpoint(TimerEndpoint):
    http_method_names = ["post", "options"]

    @allow_permission(TEAM, level="WORKSPACE")
    def post(self, request, slug):
        """Stop and save the time, with any changes the person made to it."""
        serializer = EntrySerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        with transaction.atomic():
            timer = self.timers(slug).select_for_update(of=("self",)).get()
            save_timer(timer, slug, **serializer.validated_data)
        return Response(status=status.HTTP_204_NO_CONTENT)
