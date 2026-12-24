# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Changing or deleting many entries at once. It follows the rules for a single entry, with few queries."""

# Python imports
from collections import Counter, defaultdict

# Django imports
from django.db import transaction
from django.utils import timezone

# Third party imports
from rest_framework.exceptions import PermissionDenied

# Module imports
from plane.db.models import (
    Budget,
    BudgetKind,
    BudgetState,
    ChangeKind,
    ClientWorkItem,
    Issue,
    Project,
    ProjectMember,
    Service,
    ServicePeriod,
    TimeChange,
    TimeEntry,
    WhenUsedUp,
    Workspace,
)
from plane.db.models.time_tracking import hold_project
from plane.utils.activity import record_activity
from plane.utils.budget_limits import budget_changed, counted, used_up_text
from plane.utils.budget_lines import LinePicker, covers, states
from plane.utils.budget_periods import left_on, open_for
from plane.utils.client_portal import person_name
from plane.utils.modules import module_on
from plane.utils.money import Money
from plane.utils.notify import notify
from plane.utils.portal_budget import time_taken_off
from plane.utils.time_approval import Held, name_of
from plane.utils.time_entries import CLOSED_PROJECT, NOT_ON_THE_TEAM, billed_after
from plane.utils.time_errors import refuse
from plane.utils.time_locks import all_locks
from plane.utils.time_tracking import admin_project_ids, editable_entries, team_project_ids, work_item_label

MAX_AT_ONCE = 1000
NOT_THEIRS = "You can't change this one."
CHANGED = ("service", "issue", "project", "work_item", "billable_minutes", "is_billable")
APPROVAL = ("approval", "approved_by", "approved_at", "sent_back_note", "sent_back_was")


class LeftOut(Exception):
    """Why this one stays as it is."""


class Lines:
    """The lines time can go on, read once per project and client. After that it only looks in memory."""

    def __init__(self, slug, last_day, *, with_closed):
        self.picker = LinePicker(slug)
        self.slug, self.last_day, self.with_closed = slug, last_day, with_closed
        self._lines, self._months = {}, defaultdict(list)

    def of(self, project_id, client_ids) -> dict:
        """The open lines for these clients in this project, by id, whatever the day."""
        found = {}
        for client_id in client_ids:
            key = (project_id, client_id)
            if key not in self._lines:
                open_for(self.slug, project_id, client_id, self.last_day)
                self._lines[key] = list(self.picker.lines(project_id, client_id))
                self._read_months(self._lines[key])
            found.update({line.id: line for line in self._lines[key]})
        return found

    def _read_months(self, lines):
        ids = [line.id for line in lines if line.budget.kind == BudgetKind.RETAINER and line.id not in self._months]
        if not ids:
            return
        rows = ServicePeriod.objects.filter(
            service_id__in=ids, period__state__in=states(self.with_closed), period__deleted_at__isnull=True
        )
        for row in rows.values_list("service_id", "period_id", "period__starts_on", "period__ends_on"):
            self._months[row[0]].append(row[1:])

    def month(self, line, day):
        """The month of a retainer this day is in, if the line was agreed for it."""
        return next((key for key, starts_on, ends_on in self._months[line.id] if starts_on <= day <= ends_on), None)

    def takes(self, line, day) -> bool:
        is_retainer = line.budget.kind == BudgetKind.RETAINER
        return covers(line.budget, day) and (not is_retainer or self.month(line, day) is not None)


class Change:
    """One change to many entries."""

    def __init__(self, user, slug, changes):
        self.user, self.slug, self.changes = user, slug, changes
        self.workspace = Workspace.objects.get(slug=slug)
        self.money = Money(user, slug)
        self.admin_of = admin_project_ids(user, slug)
        self.has_lines = module_on(slug, "budgets")
        self.issue = self.find_issue(changes["issue_id"]) if changes.get("issue_id") else None
        self.line = self.find_line(changes["service_id"]) if changes.get("service_id") else None
        self.picks_line = self.has_lines and "issue_id" in changes and "service_id" not in changes
        self.over = Counter()

    # What was asked for

    def find_issue(self, issue_id):
        projects = Project.objects.filter(workspace__slug=self.slug)
        if not self.money.is_admin:
            projects = projects.filter(id__in=team_project_ids(self.user, self.slug))
        issue = Issue.objects.select_related("project").get(pk=issue_id, project__in=projects)
        if issue.project.archived_at:
            refuse(CLOSED_PROJECT, field="issue_id")
        return issue

    def find_line(self, line_id):
        return Service.objects.select_related("budget").get(
            pk=line_id, budget__workspace__slug=self.slug, budget__deleted_at__isnull=True
        )

    def values(self) -> dict:
        """What was filled in, as people read it."""
        found = {}
        if "service_id" in self.changes:
            found["line"] = line_ref(self.line)
        if "issue_id" in self.changes:
            found["work_item"] = {"id": str(self.issue.id), "name": work_item_label(self.issue)} if self.issue else None
        return {
            **found,
            **{key: self.changes[key] for key in ("is_billable", "billable_minutes") if key in self.changes},
        }

    # Before the entries

    def prepare(self, entries):
        """Read everything the entries are compared with, and hold the lines that can run full."""
        self.lines = Lines(self.slug, max(entry.date for entry in entries), with_closed=self.money.is_admin)
        ids = {entry.issue_id for entry in entries if entry.issue_id} | ({self.issue.id} if self.issue else set())
        self.item_clients = dict(
            ClientWorkItem.objects.filter(issue_id__in=ids, company__deleted_at__isnull=True).values_list(
                "issue_id", "company_id"
            )
        )
        if self.issue:
            hold_project(self.issue.project_id)
            people = {entry.user_id for entry in entries}
            self.on_team = set(
                ProjectMember.objects.filter(
                    project_id=self.issue.project_id, member_id__in=people, is_active=True, role__gte=15
                ).values_list("member_id", flat=True)
            )
        self.own_line, self.last_lines = None, {}
        candidates = {self.line.id} if self.line else set()
        if self.picks_line:
            for entry in entries:
                self.place(entry)
                candidates |= set(self.candidates(entry))
            if self.issue:
                self.own_line, _ = self.lines.picker.set_line(self.issue)
            self.last_lines = self.read_last_lines(entries, candidates)
        # A deal that's reopened right now takes its budget back, so hold the ones that still take time
        budget_ids = Service.objects.filter(id__in=candidates).values("budget_id")
        budgets = Budget.objects.select_for_update(no_key=True).filter(id__in=budget_ids, state=BudgetState.ACTIVE)
        self.open_budgets = set(budgets.order_by("id").values_list("id", flat=True))
        # As it is once it's this one's turn: someone may have changed its hours meanwhile
        full = Service.objects.filter(id__in=candidates).exclude(when_used_up=WhenUsedUp.TELL)
        self.limited = {
            line.id: line
            for line in full.select_for_update(of=("self",)).select_related("budget__workspace").order_by("id")
        }
        self.left = {}

    def read_last_lines(self, entries, line_ids) -> dict:
        """The lines each person used last, per project. As ``LinePicker.pick`` looks at them."""
        used = TimeEntry.objects.filter(
            workspace=self.workspace, user_id__in={entry.user_id for entry in entries}, service_id__in=line_ids
        )
        if not self.issue:
            used = used.filter(work_item="")
        rows = used.order_by("user_id", "project_id", "service_id", "-created_at").distinct(
            "user_id", "project_id", "service_id"
        )
        found = defaultdict(list)
        for row in rows.values_list("user_id", "project_id", "service_id", "created_at"):
            found[row[0], row[1]].append((row[3], row[2]))
        return {key: [line_id for _, line_id in sorted(rows, reverse=True)] for key, rows in found.items()}

    # One entry

    def clients_of(self, entry) -> list:
        """Whose lines it can go on. Without a work item someone can pick a line of any client of the project."""
        if entry.issue_id:
            client_id = self.lines.picker.clients.client_id(self.item_clients.get(entry.issue_id), entry.project_id)
            return [client_id] if client_id else []
        return self.lines.picker.clients_in(entry.project_id)

    def candidates(self, entry) -> dict:
        return self.lines.of(entry.project_id, self.clients_of(entry))

    def place(self, entry):
        if self.issue:
            entry.issue, entry.project, entry.work_item = self.issue, self.issue.project, work_item_label(self.issue)
        elif "issue_id" in self.changes and entry.issue_id:
            entry.issue, entry.work_item = None, ""

    def pick(self, entry):
        """See ``LinePicker.pick_again``."""
        lines = {
            key: line
            for key, line in self.candidates(entry).items()
            if line.budget_id in self.open_budgets and self.lines.takes(line, entry.date)
        }
        if self.own_line and self.own_line.id in lines:
            return lines[self.own_line.id]
        if entry.service_id in lines:
            return lines[entry.service_id]
        if not entry.issue_id and len(self.clients_of(entry)) > 1:
            return None
        in_project = [line for line in lines.values() if line.budget.project_id == entry.project_id]
        if len(in_project) == 1:
            return in_project[0]
        last = self.last_lines.get((entry.user_id, entry.project_id), [])
        return next((lines[line_id] for line_id in last if line_id in lines), None)

    def apply(self, entry, locks) -> bool:
        """Change one entry, or raise ``LeftOut``. Answers whether it's different now."""
        before = before_of(entry)
        if self.issue and self.issue.project_id != entry.project_id:
            if entry.user_id not in self.on_team:
                raise LeftOut(NOT_ON_THE_TEAM)
            is_theirs = entry.user_id == self.user.id or self.money.is_admin
            if not is_theirs and self.issue.project_id not in self.admin_of:
                raise LeftOut(NOT_THEIRS)
        old_place = (entry.issue_id, entry.project_id)
        self.place(entry)
        is_elsewhere = (entry.issue_id, entry.project_id) != old_place
        try:
            entry.billable_minutes = self.billed(entry, before["billable_minutes"])
        except PermissionDenied as error:
            raise LeftOut(str(error.detail))
        entry.is_billable = entry.billable_minutes > 0
        self.put_on_line(entry, is_elsewhere)
        changed = {name for name in ("service_id", "billable_minutes") if getattr(entry, name) != before[name]}
        for lock in locks:
            if lock.keeps & changed:
                raise LeftOut(lock.message)
        self.take_room(entry, before)
        entry.changed = changed
        return bool(changed) or is_elsewhere

    def billed(self, entry, old_billed) -> int:
        data = {key: self.changes[key] for key in ("is_billable", "billable_minutes") if key in self.changes}
        if data.get("billable_minutes") == "worked":
            data["billable_minutes"] = entry.minutes
        can_bill = self.money.sees_some or entry.project_id in self.admin_of
        return billed_after(entry, data, entry.minutes, old_billed, can_bill=can_bill)

    def put_on_line(self, entry, is_elsewhere):
        if "service_id" in self.changes and self.line is None:
            entry.service = None
        elif self.line:
            if entry.service_id == self.line.id and not is_elsewhere:
                return
            line = self.candidates(entry).get(self.line.id)
            if line is None or line.budget_id not in self.open_budgets:
                raise LeftOut("This line is for another client or project, or it's closed.")
            if not self.lines.takes(line, entry.date):
                raise LeftOut("This line takes no time on that day.")
            entry.service = line
        elif is_elsewhere and self.has_lines:
            entry.service = self.pick(entry)
        elif is_elsewhere and entry.service and entry.service.budget.client_id not in self.clients_of(entry):
            entry.service = None

    def take_room(self, entry, before):
        """Whether it still fits on a line that stops. What goes past one that asks first is counted."""
        line = self.limited.get(entry.service_id)
        if line is None:
            return
        wanted = counted(line, entry.minutes, entry.billable_minutes)
        if before["service_id"] == line.id:
            wanted -= counted(line, entry.minutes, before["billable_minutes"])
        if wanted <= 0:
            return
        key = (line.id, self.lines.month(line, entry.date))
        if key not in self.left:
            self.left[key] = left_on(line, entry.date)
        left = self.left[key]
        if left is None:
            return
        past = wanted - max(left, 0)
        if past > 0:
            if line.when_used_up == WhenUsedUp.STOP:
                raise LeftOut(used_up_text(line, wanted, left))
            self.over[line.name] += past
        self.left[key] = left - wanted


def before_of(entry) -> dict:
    return {
        "service_id": entry.service_id,
        "billable_minutes": entry.billable_minutes,
        "line": line_ref(entry.service),
        "work_item": entry.work_item,
        "project": entry.project.name,
        "is_billable": entry.is_billable,
        "minutes": entry.minutes,
    }


def line_ref(line) -> dict | None:
    return {"id": str(line.id), "name": line.name, "budget": line.budget.name} if line else None


def rows_of(ids, user, slug):
    return (
        editable_entries(user, slug)
        .filter(id__in=ids)
        .select_related("issue__project", "project", "workspace", "user", "approved_by", "service__budget")
    )


@transaction.atomic
def change_many(entry_ids, changes: dict, *, user, slug, delete=False) -> dict:
    """Change or delete these entries, in one step of the history. Each one that can't change says why.

    ``changes`` can have ``service_id``, ``issue_id``, ``is_billable`` and ``billable_minutes``, which is a number or
    ``"worked"``. Takes turns with others in the order week, budget, line, entries by id.
    """
    ids = list(dict.fromkeys(entry_ids))
    change = Change(user, slug, changes)
    found = list(rows_of(ids, user, slug))
    held = Held(change.workspace, found, [], by=user)
    if found and not delete:
        change.prepare(found)
    # As they are now that nobody else can change them, the oldest first: those fill up a line first
    entries = list(rows_of(ids, user, slug).select_for_update(of=("self",)).order_by("id"))
    entries.sort(key=lambda entry: (entry.date, entry.created_at))
    locks = all_locks(entries, user)
    texts = {entry_id: NOT_THEIRS for entry_id in ids}
    done, budgets, taken_off = [], set(), []
    for entry in entries:
        # What someone else moved to another week meanwhile isn't held
        if held and held.week(entry) is None:
            texts[entry.id] = "Someone else just changed this one. Try again."
            continue
        before, old_line = before_of(entry), entry.service
        try:
            if delete:
                for lock in locks.get(entry.id, []):
                    if "delete" in lock.keeps:
                        raise LeftOut(lock.message)
            elif not change.apply(entry, locks.get(entry.id, [])):
                del texts[entry.id]
                continue
        except LeftOut as error:
            texts[entry.id] = str(error)
            continue
        del texts[entry.id]
        done.append((entry, before))
        budgets |= {line.budget_id for line in (old_line, entry.service) if line}
        if before["billable_minutes"] and (delete or old_line != entry.service or not entry.billable_minutes):
            taken_off.append((old_line, entry.date))
    if done:
        save(done, held, user, delete)
        write_down(change, done, delete)
        tell_people(change, done, delete)
        held.settle()
        budget_changed(*budgets)
        time_taken_off(taken_off)
    return {
        "changed": len(done),
        "left_out": left_out(texts, change),
        # Minutes past the hours of a line that only asks first
        "over": [{"line_name": name, "minutes": minutes} for name, minutes in change.over.items()],
    }


def left_out(texts: dict, change) -> list[dict]:
    """Which ones stayed as they were, and why. Someone who doesn't read an entry only gets the reason."""
    rows = TimeEntry.objects.filter(
        id__in=texts, workspace__slug=change.slug, project__deleted_at__isnull=True
    ).select_related("issue__project", "project")
    if not change.money.is_admin:
        rows = rows.filter(project_id__in=team_project_ids(change.user, change.slug))
    found = {entry.id: entry for entry in rows}
    return [
        {
            "entry_id": str(entry_id),
            "text": text,
            "name": name_of(entry) or entry.note or entry.project.name if (entry := found.get(entry_id)) else "",
            "date": entry.date if entry else None,
        }
        for entry_id, text in texts.items()
    ]


def save(done, held, user, delete):
    now, entries = timezone.now(), [entry for entry, _ in done]
    if delete:
        TimeEntry.objects.filter(id__in=[entry.id for entry in entries]).update(
            deleted_at=now, updated_at=now, updated_by=user
        )
        return
    for entry in entries:
        held.mark(entry, entry.changed)
        entry.updated_at, entry.updated_by = now, user
    TimeEntry.objects.bulk_update(entries, [*CHANGED, *APPROVAL, "updated_at", "updated_by"], batch_size=500)


def write_down(change, done, delete):
    kept = ("minutes", "billable_minutes", "line", "work_item", "project") if delete else None
    row = TimeChange(
        workspace=change.workspace,
        what=ChangeKind.DELETED if delete else ChangeKind.CHANGED,
        values={} if delete else change.values(),
        entries=[
            {
                "id": str(entry.id),
                "date": entry.date.isoformat(),
                "work_item": before["work_item"] or entry.note,
                "user_name": person_name(entry.user),
                "before": {key: before[key] for key in kept} if kept else differences(before, before_of(entry)),
            }
            for entry, before in done
        ],
        count=len(done),
    )
    row.save(created_by_id=change.user.id)
    record_activity(row, "created", actor=change.user, source="bulk")


def differences(before, after) -> dict:
    """The old values of what changed."""
    shown = ("line", "work_item", "project", "is_billable", "billable_minutes")
    return {key: before[key] for key in shown if before[key] != after[key]}


def tell_people(change, done, delete):
    """One message for each person whose hours someone else changed."""
    counts = Counter(entry.user for entry, _ in done if entry.user_id != change.user.id)
    for person, count in counts.items():
        notify(
            [person],
            workspace=change.workspace,
            module="time",
            record=next(entry for entry, _ in done if entry.user_id == person.id),
            text_key=f"time_weeks.notify.{'removed' if delete else 'changed'}_many",
            params={"name": person_name(change.user), "count": count},
            url=f"/{change.slug}/time/",
            actor=change.user,
        )
