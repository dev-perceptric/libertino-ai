# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Changing many work items at once.

A change is saved as a ``BulkChange`` with what each work item was before, so the whole of it can be undone.
Small ones run in the request, bigger ones in the background, ``CHUNK`` work items at a time. Each of those
steps is one transaction: what the change says it did is what happened, also when the worker stops halfway.
"""

# Python imports
import json
from collections import Counter, defaultdict
from dataclasses import dataclass, field
from datetime import date, timedelta
from math import ceil
from uuid import UUID, uuid4

# Django imports
from django.db import transaction
from django.db.models import Q
from django.utils import timezone

# Module imports
from plane.app.permissions import ROLE
from plane.bgtasks.issue_activities_task import issue_activity
from plane.bgtasks.webhook_task import model_activity
from plane.db.models import (
    BudgetState,
    BulkChange,
    BulkChangeKind,
    BulkChangeState,
    ClientCompany,
    ClientCompanyProject,
    ClientWorkItem,
    Cycle,
    CycleIssue,
    Issue,
    IssueAssignee,
    IssueLabel,
    IssueSubscriber,
    Label,
    Module,
    ModuleIssue,
    ProjectMember,
    ReviewRound,
    Service,
    State,
    StateGroup,
    User,
    WorkItemService,
)
from plane.db.models.time_tracking import hold_projects
from plane.utils.budget_lines import LinePicker, forget_line
from plane.utils.client_portal import shared_client_items
from plane.utils.client_sharing import (
    SharingRefused,
    bring_back_rounds,
    check_company,
    check_not_shared,
    pick_company,
    public_comments_on,
)
from plane.utils.exception_logger import log_exception
from plane.utils.modules import module_on
from plane.utils.notify import notify
from plane.utils.time_tracking import is_workspace_admin

MAX_ITEMS = 1000
IN_REQUEST = 50
CHUNK = 50
UNDO_SECONDS = 30
# A change that didn't get any further for this long has no worker anymore
DEAD_AFTER = timedelta(minutes=5)
SKIPPED_SHOWN = 20
PREVIEW_ROWS = 200
MAX_DAYS = 3650

STOPPED_UNDOING = "We stopped after a problem, so not everything is undone. Try again."
STOPPED = "We stopped after a problem. What's done is listed here, and you can undo it."
BUSY = (BulkChangeState.WAITING, BulkChangeState.RUNNING, BulkChangeState.UNDOING)
PRIORITIES = [value for value, _ in Issue.PRIORITY_CHOICES]
DATES = ("start_date", "target_date")
FIELDS = ("state_id", "priority", *DATES)
# What a work item has any number of: the table, and the column next to ``issue``
RELATIONS = {
    "people": (IssueAssignee, "assignee_id"),
    "labels": (IssueLabel, "label_id"),
    "modules": (ModuleIssue, "module_id"),
    "cycle_id": (CycleIssue, "cycle_id"),
}


class BulkError(Exception):
    """Why a change can't be made, in words for whoever asked."""

    def __init__(self, message, status=400, **extra):
        super().__init__(message)
        self.status = status
        self.payload = {"error": message, **extra}


class TooLate(BulkError):
    def __init__(self):
        super().__init__(f"The {UNDO_SECONDS} seconds are over, so this can't be undone anymore.", status=409)


class StillRunning(BulkError):
    def __init__(self):
        super().__init__("This change is still running. You can undo it when it's done.", status=409)


class Skip(Exception):
    """This work item stays as it is. ``str`` is the reason."""


def plain(value):
    """A value the way it's stored in a change."""
    if isinstance(value, UUID):
        return str(value)
    return value.isoformat() if isinstance(value, date) else value


def as_uuid(value):
    try:
        return UUID(str(value))
    except ValueError:
        return None


# What was asked for


def clean_ids(ids):
    ids = list(dict.fromkeys(str(value) for value in ids)) if isinstance(ids, list) else []
    if not ids:
        raise BulkError("Select at least one work item.")
    if len(ids) > MAX_ITEMS:
        raise BulkError(f"You can change up to {MAX_ITEMS:,} work items at a time.")
    return ids


def by_depth(issues):
    """Parents before their sub-items, else in the order of their numbers."""
    parents = {issue.id: issue.parent_id for issue in issues}

    def depth(issue):
        steps, parent, seen = 0, issue.parent_id, {issue.id}
        while parent in parents and parent not in seen:
            seen.add(parent)
            steps, parent = steps + 1, parents[parent]
        return steps

    return sorted(issues, key=lambda issue: (depth(issue), str(issue.project_id), issue.sequence_id))


def split_items(ids, user, slug, *, needs_member=False, lock=False):
    """The work items this person may change, and the others with the reason.

    The same rule as for one work item: members of the project, admins of the workspace who are in it, and
    guests for what they made themselves. Work they can't see is ``gone``, just like work that doesn't exist.
    """
    issues = Issue.objects.filter(
        id__in=[value for value in map(as_uuid, ids) if value],
        workspace__slug=slug,
        is_draft=False,
        project__deleted_at__isnull=True,
    )
    if lock:
        # Always in the same order, so two changes never wait for each other
        issues = issues.select_for_update(of=("self",)).order_by("id")
    found = {str(issue.id): issue for issue in issues.select_related("project__workspace", "state")}
    roles = dict(
        ProjectMember.objects.filter(
            member=user, is_active=True, project_id__in={issue.project_id for issue in found.values()}
        ).values_list("project_id", "role")
    )
    is_admin = is_workspace_admin(user, slug)

    def reason(issue):
        role = roles.get(issue.project_id) if issue else None
        if role is None:
            return "gone"
        if role < ROLE.MEMBER.value and not is_admin:
            is_own = issue.created_by_id == user.id
            if not is_own and not issue.project.guest_view_all_features:
                return "gone"
            if not is_own or needs_member:
                return "no_access"
        return why_untouched(issue)

    allowed, skipped = [], []
    for value in ids:
        issue = found.get(str(as_uuid(value)))
        why = reason(issue)
        if why:
            skipped.append({"id": value[:64], "reason": why})
        else:
            allowed.append(issue)
    return by_depth(allowed), skipped


def needs_member(kind, request):
    """Whether guests can't make this change, not even to work of their own.

    Moving takes the team's internal comments and hours along to where a guest may be a member.
    """
    return kind == BulkChangeKind.MOVE or bool(
        {"modules", "cycle_id", "client", "service_id"} & set(request.get("values", {}))
    )


def closing_items(ids, project_id):
    """The work that's still open in a project that was just closed. Closing it was allowed, so this is too."""
    issues = Issue.objects.filter(id__in=ids, project_id=project_id, archived_at__isnull=True)
    return list(
        issues.exclude(state__group__in=["completed", "cancelled", "triage"])
        .select_for_update(of=("self",))
        .order_by("id")
        .select_related("project__workspace", "state")
    )


def why_untouched(issue):
    if issue.archived_at or issue.project.archived_at:
        return "archived"
    if issue.state and issue.state.group == StateGroup.TRIAGE.value:
        return "in_intake"
    return None


def only_project(issues):
    project_ids = {issue.project_id for issue in issues}
    if len(project_ids) > 1:
        raise BulkError("Pick work items from one project to change this.")
    return next(iter(project_ids))


def clean_picks(value, message):
    """``{"ids": [...], "mode": "add" | "replace"}`` with the ids checked for their form."""
    ids = value.get("ids") if isinstance(value, dict) else None
    mode = value.get("mode") if isinstance(value, dict) else None
    if not isinstance(ids, list) or mode not in ("add", "replace") or (mode == "add" and not ids):
        raise BulkError(message)
    ids = list(dict.fromkeys(as_uuid(value) for value in ids))
    if None in ids or len(ids) > 100:
        raise BulkError(message)
    return {"ids": [str(value) for value in ids], "mode": mode}


def clean_date(value):
    if value is None:
        return None
    try:
        return date.fromisoformat(value).isoformat()
    except (TypeError, ValueError):
        raise BulkError("Pick a date.")


def clean_set(data, issues, slug):
    """What to set, after checking every id in it. Raises ``BulkError``."""
    values = data.get("values")
    known = {*FIELDS, *RELATIONS, "client", *(["service_id"] if module_on(slug, "budgets") else [])}
    if not isinstance(values, dict) or not values or set(values) - known:
        raise BulkError("Pick what you'd like to change.")
    project_ids = {issue.project_id for issue in issues}
    cleaned = {}
    if "state_id" in values:
        project_id, state_id = only_project(issues), as_uuid(values["state_id"])
        if not State.objects.filter(pk=state_id, project_id=project_id).exists():
            raise BulkError("Pick a state from this project.")
        cleaned["state_id"] = str(state_id)
    if "priority" in values:
        if values["priority"] not in PRIORITIES:
            raise BulkError("Pick a priority.")
        cleaned["priority"] = values["priority"]
    for key in DATES:
        if key in values:
            cleaned[key] = clean_date(values[key])
    start, due = (cleaned.get(key) for key in DATES)
    if start and due and start > due:
        raise BulkError("The due date needs to be after the start date.")

    if "people" in values:
        message = "Pick people who are on these projects."
        cleaned["people"] = clean_picks(values["people"], message)
        members = members_of(project_ids)
        if any(not set(map(UUID, cleaned["people"]["ids"])) <= members[project_id] for project_id in project_ids):
            raise BulkError(message)
    for key, model in (("labels", Label), ("modules", Module)):
        if key not in values:
            continue
        message = f"Pick {key} from this project."
        cleaned[key] = clean_picks(values[key], message)
        ids = cleaned[key]["ids"]
        if ids:
            rows = model.objects.filter(pk__in=ids, project_id=only_project(issues))
            if key == "modules":
                rows = rows.filter(archived_at__isnull=True)
            if rows.count() != len(ids):
                raise BulkError(message)
    if "cycle_id" in values:
        cleaned["cycle_id"] = clean_cycle(values["cycle_id"], issues)
    if "client" in values:
        cleaned["client"] = clean_client(values["client"], project_ids, slug)
    if "service_id" in values:
        cleaned["service_id"] = clean_line(values["service_id"], slug)
    return {"values": cleaned}


def clean_cycle(value, issues):
    if value is None:
        return None
    cycle = Cycle.objects.filter(pk=as_uuid(value), project_id=only_project(issues), archived_at__isnull=True).first()
    if cycle is None:
        raise BulkError("Pick a cycle from this project.")
    if cycle.end_date and cycle.end_date < timezone.now():
        raise BulkError("This cycle has ended, so nothing can be added to it.")
    return str(cycle.id)


def clean_client(value, project_ids, slug):
    is_shared = value.get("is_shared") if isinstance(value, dict) else None
    if not isinstance(is_shared, bool):
        raise BulkError("Choose whether to share these with a client.")
    company_id = value.get("company_id")
    if not is_shared or company_id is None:
        return {"is_shared": is_shared, "company_id": None}
    company = ClientCompany.objects.filter(
        pk=as_uuid(company_id),
        workspace__slug=slug,
        archived_at__isnull=True,
        company_projects__project_id__in=project_ids,
        company_projects__deleted_at__isnull=True,
    ).first()
    if company is None:
        raise BulkError("Pick a client of this project.")
    return {"is_shared": True, "company_id": str(company.id)}


def clean_line(value, slug):
    """Which work items it can take is up to each of them."""
    if value is None:
        return None
    line = Service.objects.filter(
        pk=as_uuid(value), budget__workspace__slug=slug, budget__deleted_at__isnull=True, closed_at__isnull=True
    )
    if not line.filter(budget__state=BudgetState.ACTIVE).exists():
        raise BulkError("Pick a budget line that's open.")
    return str(line.get().id)


def members_of(project_ids):
    """Who can be given work in each project."""
    members = defaultdict(set)
    rows = ProjectMember.objects.filter(
        project_id__in=project_ids, role__gte=ROLE.MEMBER.value, is_active=True, member__is_active=True
    )
    for project_id, member_id in rows.values_list("project_id", "member_id"):
        members[project_id].add(member_id)
    return members


# Making the change


@dataclass
class Plan:
    """What changes about one work item."""

    fields: dict = field(default_factory=dict)
    # {key of RELATIONS: ids to add}, {key of RELATIONS: rows to remove}
    add: dict = field(default_factory=dict)
    remove: dict = field(default_factory=dict)
    # False to stop sharing, else the company to share with
    client: object = None
    # The budget line before and after. None in it: no line
    line: tuple | None = None


def new_result(issue):
    return {"id": str(issue.id), "fields": {}, "client_fields": {}, "added": {}, "removed": {}, "created": []}


class SetFields:
    """Sets what was asked for. ``load`` reads what a batch has now, ``plan`` decides, ``apply`` writes."""

    def __init__(self, request, actor):
        self.values = request.get("values", {})
        self.actor = actor
        state_id = self.values.get("state_id")
        self.state = State.objects.get(pk=state_id) if state_id else None

    def wanted(self, issue):
        """The new value of each plain field."""
        return {
            key: date.fromisoformat(value) if key in DATES and value else as_uuid(value) if key == "state_id" else value
            for key, value in self.values.items()
            if key in FIELDS
        }

    def load(self, issues):
        ids = [issue.id for issue in issues]
        self.rows = {}
        for key, (model, column) in RELATIONS.items():
            if key not in self.values:
                continue
            self.rows[key] = defaultdict(dict)
            for issue_id, value, row_id in model.objects.filter(issue_id__in=ids).values_list("issue_id", column, "id"):
                self.rows[key][issue_id].setdefault(value, []).append(row_id)
        if "people" in self.values:
            self.members = members_of({issue.project_id for issue in issues})
        if "client" in self.values:
            self.load_clients(issues, ids)
        if "service_id" in self.values and issues:
            self.load_lines(issues, ids)

    def load_lines(self, issues, ids):
        """The line each of them has, and in which projects and for which client the new one is."""
        self.lines = dict(WorkItemService.objects.filter(issue_id__in=ids).values_list("issue_id", "service_id"))
        self.line_id = as_uuid(self.values["service_id"]) if self.values["service_id"] else None
        if self.line_id is None:
            return
        self.picker = LinePicker(issues[0].project.workspace.slug)
        given = ClientWorkItem.objects.filter(issue_id__in=ids, company__deleted_at__isnull=True)
        self.given = dict(given.values_list("issue_id", "company_id"))
        line = Service.objects.select_related("budget").filter(pk=self.line_id).first()
        # It can be closed or gone since the change was asked for
        lines = self.picker.lines(line.budget.project_id, line.budget.client_id) if line else Service.objects.none()
        self.budget = line.budget if lines.filter(pk=self.line_id).exists() else None

    def load_clients(self, issues, ids):
        items = ClientWorkItem.objects.filter(issue_id__in=ids, company__deleted_at__isnull=True)
        self.items = {item.issue_id: item for item in items.select_related("company")}
        self.reviewed = set(
            ReviewRound.objects.filter(client_item__issue_id__in=ids).values_list("client_item_id", flat=True)
        )
        self.commented = set(public_comments_on(ids).order_by().values_list("issue_id", flat=True).distinct())
        self.linked, self.companies = defaultdict(set), defaultdict(dict)
        links = ClientCompanyProject.objects.filter(
            project_id__in={issue.project_id for issue in issues}, company__deleted_at__isnull=True
        )
        for link in links.select_related("company"):
            self.linked[link.project_id].add(link.company_id)
            if link.company.archived_at is None:
                self.companies[link.project_id][str(link.company_id)] = link.company

    def plan(self, issue):
        plan = Plan({key: value for key, value in self.wanted(issue).items() if getattr(issue, key) != value})
        start, due = (plan.fields.get(key, getattr(issue, key)) for key in DATES)
        if any(key in plan.fields for key in DATES) and start and due and start > due:
            raise Skip("wrong_dates")
        for key in self.rows:
            self.plan_relation(plan, issue, key)
        if "client" in self.values:
            try:
                self.plan_client(plan, issue)
            except SharingRefused as e:
                raise Skip(e.reason)
        if "service_id" in self.values:
            self.plan_line(plan, issue)
        if not plan.fields and not plan.add and not plan.remove and plan.client is None and plan.line is None:
            raise Skip("unchanged")
        return plan

    def plan_relation(self, plan, issue, key):
        value, has = self.values[key], self.rows[key][issue.id]
        if key == "cycle_id":
            value = {"ids": [value] if value else [], "mode": "replace"}
        wanted = [UUID(row_id) for row_id in value["ids"]]
        if key == "people":
            # Someone may have left since the change was asked for
            wanted = [row_id for row_id in wanted if row_id in self.members[issue.project_id]]
        add = [row_id for row_id in wanted if row_id not in has]
        if add:
            plan.add[key] = add
        if value["mode"] == "replace":
            remove = [row_id for current, row_ids in has.items() if current not in wanted for row_id in row_ids]
            if remove:
                plan.remove[key] = remove

    def plan_client(self, plan, issue):
        value, item = self.values["client"], self.items.get(issue.id)
        if not value["is_shared"]:
            check_not_shared(item)
            if item and item.is_shared:
                plan.client = False
            return
        companies, company_id = self.companies[issue.project_id], value["company_id"]
        if company_id and company_id not in companies:
            raise Skip("client_not_on_project")
        company = pick_company(item, companies, self.linked[issue.project_id], company_id)
        check_company(item, company, bool(item and item.id in self.reviewed), issue.id in self.commented)
        if item is None or not item.is_shared or item.company_id != company.id:
            plan.client = company

    def plan_line(self, plan, issue):
        before = self.lines.get(issue.id)
        if before == self.line_id:
            return
        if self.line_id:
            # The one it gets in the same change counts
            company_id = plan.client.id if plan.client else self.given.get(issue.id)
            client_id = self.picker.clients.client_id(company_id, issue.project_id)
            if (
                self.budget is None
                or client_id != self.budget.client_id
                or self.budget.project_id not in (None, issue.project_id)
            ):
                raise Skip("wrong_line")
        plan.line = (before, self.line_id)

    def preview(self, planned):
        """What to show next to the numbers before anything changes."""
        return {}

    def check_request(self, planned):
        """Raise ``BulkError`` when an answer is missing that these work items need."""

    def finish(self, results):
        """Runs once at the end, also when the change stopped halfway. Can add to the results."""

    def row(self, model, issue, **fields):
        """A new row for ``bulk_create``, which skips what ``save`` fills in."""
        return model(
            id=uuid4(),
            issue=issue,
            project_id=issue.project_id,
            workspace_id=issue.workspace_id,
            created_by_id=self.actor.id,
            **fields,
        )

    def apply(self, planned):
        """Write the plans of ``[(issue, plan)]``. Returns a result for each, with all that undoing it needs."""
        new_rows, old_rows, results = defaultdict(list), defaultdict(list), []
        for issue, plan in planned:
            result = new_result(issue)
            if plan.fields:
                self.save_fields(issue, plan.fields, result)
            for key, ids in plan.add.items():
                model, column = RELATIONS[key]
                rows = [self.row(model, issue, **{column: row_id}) for row_id in ids]
                new_rows[model] += rows
                result["added"][model.__name__] = [str(row.id) for row in rows]
            for key, ids in plan.remove.items():
                model = RELATIONS[key][0]
                old_rows[model] += ids
                result["removed"][model.__name__] = [str(row_id) for row_id in ids]
            results.append(result)
        self.apply_clients(planned, results, new_rows)
        self.apply_lines(planned, results, new_rows)
        now = timezone.now()
        for model, ids in old_rows.items():
            model.objects.filter(id__in=ids).update(deleted_at=now)
        for model, rows in new_rows.items():
            # Someone else can add the same thing at the same moment
            model.objects.bulk_create(rows, ignore_conflicts=True)
        return results

    def apply_lines(self, planned, results, new_rows):
        """The planned hours of a work item stay, whatever line it gets."""
        changed = {issue.id: issue for issue, plan in planned if plan.line}
        for (_, plan), result in zip(planned, results):
            if plan.line:
                result["line"] = [plain(value) for value in plan.line]
        if not changed:
            return
        rows = WorkItemService.objects.filter(issue_id__in=changed)
        if self.line_id is None:
            forget_line(rows)
            return
        there = set(rows.values_list("issue_id", flat=True))
        rows.update(service_id=self.line_id, updated_at=timezone.now())
        new_rows[WorkItemService] += [
            self.row(WorkItemService, issue, service_id=self.line_id)
            for issue_id, issue in changed.items()
            if issue_id not in there
        ]

    def save_fields(self, issue, fields, result):
        for key, value in fields.items():
            result["fields"][key] = [plain(getattr(issue, key)), plain(value)]
            setattr(issue, key, value)
        if "state_id" in fields:
            issue.state = self.state
            before = issue.completed_at
        issue.updated_by_id = self.actor.id
        # Without a request there's nobody to take ``updated_by`` from
        issue.save(update_fields=[*fields, "updated_by_id", "updated_at"], disable_auto_set_user=True)
        if "state_id" in fields:
            result["fields"]["completed_at"] = [plain(before), plain(issue.completed_at)]

    def apply_clients(self, planned, results, new_rows):
        to_hide = [self.items[issue.id].id for issue, plan in planned if plan.client is False]
        # Locked, so an answer that comes in right now is either saved first or finds nothing to answer
        open_rounds = defaultdict(list)
        if to_hide:
            rounds = ReviewRound.objects.select_for_update().filter(client_item_id__in=to_hide, decision="")
            for item_id, round_id in rounds.values_list("client_item_id", "id"):
                open_rounds[item_id].append(round_id)
            ReviewRound.objects.filter(id__in=[row_id for ids in open_rounds.values() for row_id in ids]).update(
                deleted_at=timezone.now()
            )
            ClientWorkItem.objects.filter(id__in=to_hide).update(is_shared=False)
        shared = [issue.id for issue, plan in planned if plan.client]
        listening = set()
        if shared:
            listening = set(
                IssueSubscriber.objects.filter(issue_id__in=shared, subscriber=self.actor).values_list(
                    "issue_id", flat=True
                )
            )
        for (issue, plan), result in zip(planned, results):
            if plan.client is None:
                continue
            item = self.items.get(issue.id)
            if plan.client is False:
                # The versions that are taken back are for this client only
                company_id = plain(item.company_id)
                result["client_fields"] = {"is_shared": [True, False], "company_id": [company_id, company_id]}
                if open_rounds[item.id]:
                    result["removed"]["ReviewRound"] = [str(round_id) for round_id in open_rounds[item.id]]
                continue
            if item is None:
                row = self.row(ClientWorkItem, issue, company_id=plan.client.id)
                new_rows[ClientWorkItem].append(row)
                result["added"]["ClientWorkItem"] = [str(row.id)]
            else:
                after = {"is_shared": True, "company_id": plan.client.id}
                result["client_fields"] = {
                    key: [plain(getattr(item, key)), plain(value)]
                    for key, value in after.items()
                    if getattr(item, key) != value
                }
                ClientWorkItem.objects.filter(pk=item.pk).update(**after)
            if issue.id not in listening:
                row = self.row(IssueSubscriber, issue, subscriber_id=self.actor.id)
                new_rows[IssueSubscriber].append(row)
                result["added"]["IssueSubscriber"] = [str(row.id)]


def moved_dates(issue, days, part):
    """The new start and due date. ``part`` is ``both``, or ``due`` to give the work more or less time."""
    if issue.target_date is None and (part == "due" or issue.start_date is None):
        raise Skip("no_dates")
    try:
        start, due = (value and value + timedelta(days=days) for value in (issue.start_date, issue.target_date))
    except OverflowError:
        raise Skip("wrong_dates")
    return issue.start_date if part == "due" else start, due


class MoveDates(SetFields):
    def __init__(self, request, actor):
        super().__init__(request, actor)
        self.days, self.part = request["days"], request["part"]

    def wanted(self, issue):
        return dict(zip(DATES, moved_dates(issue, self.days, self.part)))

    def preview(self, planned):
        return {
            "items": [
                {
                    "id": str(issue.id),
                    "key": f"{issue.project.identifier}-{issue.sequence_id}",
                    "name": issue.name,
                    **{key: plain(getattr(issue, key)) for key in DATES},
                    **{f"new_{key}": plain(plan.fields.get(key, getattr(issue, key))) for key in DATES},
                }
                for issue, plan in planned[:PREVIEW_ROWS]
            ]
        }


def clean_move_dates(data):
    days, part = data.get("days"), data.get("part")
    if type(days) is not int or not days or abs(days) > MAX_DAYS:
        raise BulkError("Pick how many days to move them, up to 10 years.")
    if part not in ("both", "due"):
        raise BulkError("Choose which dates to move.")
    return {"days": days, "part": part}


def handler_for(kind, request, actor):
    from plane.utils.work_item_moves import CopyToProject, MoveToProject

    return {
        BulkChangeKind.SET: SetFields,
        BulkChangeKind.MOVE_DATES: MoveDates,
        BulkChangeKind.COPY: CopyToProject,
        BulkChangeKind.MOVE: MoveToProject,
    }[kind](request, actor)


def clean_request(kind, data, issues, user, slug):
    """What was asked for, with every id in it checked. Raises ``BulkError``."""
    if kind == BulkChangeKind.MOVE_DATES:
        return clean_move_dates(data)
    if kind in (BulkChangeKind.COPY, BulkChangeKind.MOVE):
        from plane.utils.work_item_moves import clean_to_project

        return clean_to_project(kind, data, issues, user, slug)
    return clean_set(data, issues, slug)


def plan_items(handler, issues):
    """``([(issue, plan)], skipped)`` for work items that may be changed."""
    planned, skipped = [], []
    if issues:
        handler.load(issues)
    for issue in issues:
        try:
            planned.append((issue, handler.plan(issue)))
        except Skip as e:
            skipped.append({"id": str(issue.id), "reason": str(e)})
    return planned, skipped


def start_bulk_change(*, workspace, actor, kind, request, issues, skipped):
    """Save the change and run it: right away for a few work items, else in the background."""
    change = BulkChange.objects.create(
        workspace=workspace,
        actor=actor,
        kind=kind,
        request=request,
        issue_ids=[str(issue.id) for issue in issues],
        skipped=skipped,
    )
    if len(issues) <= IN_REQUEST:
        run_bulk_change(change.id)
    else:
        from plane.bgtasks.bulk_change_task import run_bulk_change_task

        transaction.on_commit(lambda: run_bulk_change_task.delay(str(change.id)))
    change.refresh_from_db()
    return change


def update_change(change, **fields):
    """Save fields of a change. ``updated_at`` also says that someone is still working on it."""
    BulkChange.objects.filter(pk=change.pk).update(updated_at=timezone.now(), **fields)
    for key, value in fields.items():
        setattr(change, key, value)


def run_bulk_change(change_id):
    waiting = BulkChange.objects.filter(pk=change_id, state=BulkChangeState.WAITING)
    # Of two workers with the same change, one gets to run it
    if not waiting.update(state=BulkChangeState.RUNNING, updated_at=timezone.now()):
        return
    change = BulkChange.objects.select_related("actor", "workspace").get(pk=change_id)
    try:
        handler = handler_for(change.kind, change.request, change.actor)
        handler.moving = set(map(UUID, change.issue_ids))
        for start in range(0, len(change.issue_ids), CHUNK):
            if not run_chunk(change, handler, change.issue_ids[start : start + CHUNK]):
                return
        with transaction.atomic():
            handler.finish(change.results)
            update_change(change, state=BulkChangeState.DONE, finished_at=timezone.now(), results=change.results)
            transaction.on_commit(lambda: tell_the_team(change))
    except Exception as e:
        log_exception(e)
        tidy_up(change)
        BulkChange.objects.filter(pk=change_id, state=BulkChangeState.RUNNING).update(
            state=BulkChangeState.FAILED, error=STOPPED, finished_at=timezone.now(), updated_at=timezone.now()
        )
    if any("state_id" in result["fields"] for result in change.results):
        tell_clients_later(change)


def tidy_up(change):
    """Finish a change that stopped halfway, so what it did can stay like this."""
    try:
        with transaction.atomic():
            handler_for(change.kind, change.request, change.actor).finish(change.results)
            update_change(change, results=change.results)
    except Exception as e:
        log_exception(e)


def tell_clients_later(change):
    """Clients hear about it when it can't be undone anymore."""
    from plane.bgtasks.bulk_change_task import tell_clients_about_bulk_change

    transaction.on_commit(
        lambda: tell_clients_about_bulk_change.apply_async(args=[str(change.id)], countdown=UNDO_SECONDS + 5)
    )


def hold_projects_of(issue_ids, *others):
    """Before the work items, in the same order as someone who closes the project. New rows need it at the end."""
    projects = Issue.objects.filter(id__in=issue_ids).order_by().values_list("project_id", flat=True).distinct()
    hold_projects({*projects, *filter(None, others)})


def run_chunk(change, handler, ids):
    """Change the next few work items. False when the change was stopped meanwhile."""
    with transaction.atomic():
        hold_projects_of(ids, change.request.get("project_id"))
        current = BulkChange.objects.select_for_update().get(pk=change.pk)
        if current.state != BulkChangeState.RUNNING:
            return False
        # Work items and access can be different by the time it's their turn
        if "closing_project" in change.request:
            issues, gone = closing_items(ids, change.request["closing_project"]), []
        else:
            for_members = needs_member(change.kind, change.request)
            issues, gone = split_items(ids, change.actor, change.workspace.slug, needs_member=for_members, lock=True)
        planned, skipped = plan_items(handler, issues)
        issue_ids = [issue.id for issue, _ in planned]
        before = snapshot(issue_ids)
        results = handler.apply(planned) if planned else []
        send_history(change, change.actor, before, snapshot(issue_ids))
        copies = [issue_id for result in results for issue_id in result["created"]]
        send_copies(change, change.actor, copies, "created")
        update_change(
            change,
            results=[*current.results, *results],
            skipped=[*current.skipped, *gone, *skipped],
        )
    return True


# Undoing it


def undo_bulk_change(change, *, actor, within_time=True):
    """Put everything back that nobody changed since."""
    with transaction.atomic():
        change = BulkChange.objects.select_for_update(of=("self",)).select_related("workspace").get(pk=change.pk)
        settle(change)
        if change.state in BUSY:
            raise StillRunning()
        if change.state == BulkChangeState.UNDONE:
            raise BulkError("This change is already undone.", status=409)
        if within_time and not undo_seconds_left(change):
            raise TooLate()
        request = {**change.request, "undone_by": str(actor.id)}
        update_change(change, state=BulkChangeState.UNDOING, error="", request=request)
    if len(change.results) <= IN_REQUEST:
        run_undo(change.id)
    else:
        from plane.bgtasks.bulk_change_task import undo_bulk_change_task

        transaction.on_commit(lambda: undo_bulk_change_task.delay(str(change.id)))
    change.refresh_from_db()
    return change


def run_undo(change_id):
    try:
        while undo_chunk(change_id):
            pass
    except Exception as e:
        log_exception(e)
        BulkChange.objects.filter(pk=change_id, state=BulkChangeState.UNDOING).update(
            state=BulkChangeState.FAILED,
            error=STOPPED_UNDOING,
            finished_at=timezone.now(),
            updated_at=timezone.now(),
        )


def undo_chunk(change_id):
    """Put the next few work items back. False when there's nothing left to do."""
    with transaction.atomic():
        todo = [result for result in BulkChange.objects.get(pk=change_id).results if not result.get("undone")][:CHUNK]
        came_from = [result["fields"].get("project_id", [None])[0] for result in todo]
        hold_projects_of([issue_id for result in todo for issue_id in (result["id"], *result["created"])], *came_from)
        changes = BulkChange.objects.select_for_update(of=("self",)).select_related("workspace", "actor")
        change = changes.get(pk=change_id)
        if change.state != BulkChangeState.UNDOING:
            return False
        todo = [result for result in change.results if not result.get("undone")][:CHUNK]
        if not todo:
            separate(change)
            update_change(change, state=BulkChangeState.UNDONE, undone_at=timezone.now())
            return False
        kept = put_back(change, todo)
        for result in todo:
            result["undone"] = True
        update_change(change, results=change.results, kept=change.kept + kept)
    return True


def separate(change):
    """After undoing a move: cut the links between what went back and what stayed."""
    if change.kind != BulkChangeKind.MOVE:
        return
    from plane.utils.work_item_moves import part_ways

    stayed = [result["id"] for result in change.results if result.get("stayed")]
    back = [result["id"] for result in change.results if not result.get("stayed")]
    part_ways(stayed, back, change.request["project_id"])


def put_back(change, results):
    """Undo these results. Returns how many work items weren't put back, or only partly."""
    return Undo(change, results).run()


class Undo:
    """Puts work items back to what they were, except for what someone changed since."""

    def __init__(self, change, results):
        self.change = change
        self.actor = User.objects.get(pk=change.request.get("undone_by", change.actor_id))
        self.kept = set()
        if change.kind == BulkChangeKind.COPY:
            # The work items themselves didn't change, so what happened to them doesn't matter
            self.results = results
            return
        issues = (
            Issue.objects.select_for_update(of=("self",))
            .filter(id__in=[result["id"] for result in results], project__deleted_at__isnull=True)
            .select_related("project__workspace", "state")
            .order_by("id")
        )
        self.issues = {str(issue.id): issue for issue in issues}
        not_theirs = self.out_of_reach()
        self.results = []
        for result in results:
            issue = self.issues.get(result["id"])
            # Deleted since, or in a project that was closed since
            if issue is None or why_untouched(issue) == "archived" or result["id"] in not_theirs:
                self.kept.add(result["id"])
            else:
                self.results.append(result)

    def out_of_reach(self):
        """Work items this person can't change anymore. Whoever opens a project again may do so for all of it."""
        if "closing_project" in self.change.request:
            return set()
        for_members = needs_member(self.change.kind, self.change.request)
        _, skipped = split_items(list(self.issues), self.actor, self.change.workspace.slug, needs_member=for_members)
        return {row["id"] for row in skipped if row["reason"] in ("gone", "no_access")}

    def run(self):
        if self.change.kind == BulkChangeKind.COPY:
            self.remove_copies()
            return len(self.kept)
        ids = [UUID(result["id"]) for result in self.results]
        if ids:
            back = self.moves_back()
            ids = [UUID(result["id"]) for result in self.results]
            before = snapshot(ids)
            self.restore_fields()
            for model, column in [*RELATIONS.values(), (IssueSubscriber, "subscriber_id")]:
                self.restore_rows(model, column, ids)
            self.restore_clients(ids)
            self.restore_lines(ids)
            if self.change.clients_told_at:
                self.expect_news(ids)
            if back:
                self.kept |= {str(issue_id) for issue_id in back.finish(ids)}
            send_history(self.change, self.actor, before, snapshot(ids))
        return len(self.kept)

    def expect_news(self, issue_ids):
        """Clients heard that these are finished. When they are again, that's news again."""
        from plane.bgtasks.client_portal_task import take_progress

        for item in shared_client_items().filter(issue_id__in=issue_ids, is_request=True):
            take_progress(item)

    def remove_copies(self):
        """Delete the copies nobody used or changed yet, where this person still can."""
        from plane.utils.work_item_moves import copies_to_keep

        made = {issue_id: result for result in self.results for issue_id in result["created"]}
        copies, _ = split_items(list(made), self.actor, self.change.workspace.slug, lock=True)
        used, gone = copies_to_keep({UUID(issue_id): result.get("copy") for issue_id, result in made.items()}), []
        for issue in copies:
            if issue.id not in used:
                issue.delete()
                gone.append(str(issue.id))
        left = Issue.objects.filter(id__in=made).values_list("id", flat=True)
        self.kept |= {made[str(issue_id)]["id"] for issue_id in left}
        send_copies(self.change, self.actor, gone, "deleted")

    def moves_back(self):
        """Take out the work items that can't go back to their old project. Returns what the others need."""
        from plane.utils.work_item_moves import MoveBack, restore_relations

        moved = [result for result in self.results if "project_id" in result["fields"]]
        if not moved:
            return None
        back = MoveBack(self.change, moved, self.issues, self.actor)
        stay = {str(issue_id) for issue_id in back.staying()}
        for result in moved:
            if result["id"] in stay:
                result["stayed"] = True
        self.kept |= stay
        self.results = [result for result in self.results if result["id"] not in stay]
        restore_relations(self.results)
        return back

    def restore_fields(self):
        states = {result["fields"]["state_id"][0] for result in self.results if "state_id" in result["fields"]}
        states = set(map(str, State.all_state_objects.filter(id__in=states - {None}).values_list("id", flat=True)))
        changed, names = [], set()
        for result in self.results:
            issue, fields = self.issues[result["id"]], result["fields"]
            back = {}
            for key, (old, new) in fields.items():
                if key == "completed_at":
                    continue
                if plain(getattr(issue, key)) != new or (key == "state_id" and old not in states):
                    self.kept.add(result["id"])
                    # After a move, what they changed to belongs to the other project
                    if "project_id" not in fields or old is None:
                        continue
                back[key] = old
            start, due = (back.get(key, plain(getattr(issue, key))) for key in DATES)
            if any(key in back for key in DATES) and start and due and start > due:
                # Someone changed the other one since, and only one of them can go back
                self.kept.add(result["id"])
                back = {key: value for key, value in back.items() if key not in DATES}
            if "state_id" in back and "completed_at" in fields:
                back["completed_at"] = fields["completed_at"][0]
            for key, value in back.items():
                column = Issue._meta.get_field(key)
                setattr(issue, key, column.to_python(value))
                names.add(column.name)
            if back:
                issue.updated_by_id, issue.updated_at = self.actor.id, timezone.now()
                changed.append(issue)
        if changed:
            Issue.objects.bulk_update(changed, [*names, "updated_by", "updated_at"])

    def row_ids(self, kind, model):
        return {row_id: result["id"] for result in self.results for row_id in result[kind].get(model.__name__, [])}

    def restore_rows(self, model, column, issue_ids):
        """Take away the rows that were added, bring back those that were removed."""
        added, removed = self.row_ids("added", model), self.row_ids("removed", model)
        if not added and not removed:
            return
        model.objects.filter(id__in=added).update(deleted_at=timezone.now())
        live = set(model.objects.filter(issue_id__in=issue_ids).values_list("issue_id", column))
        in_cycle = {issue_id for issue_id, _ in live}
        rows = model.all_objects.filter(id__in=[*added, *removed]).values_list("id", "issue_id", column)
        back = []
        for row_id, issue_id, value in rows:
            if (issue_id, value) in live:
                # Someone chose the same thing since, so this is theirs now
                if str(row_id) in added:
                    self.kept.add(added[str(row_id)])
            elif str(row_id) in removed:
                if model is CycleIssue and issue_id in in_cycle:
                    self.kept.add(removed[str(row_id)])
                    continue
                back.append(row_id)
                live.add((issue_id, value))
        model.all_objects.filter(id__in=back).update(deleted_at=None)

    def restore_clients(self, issue_ids):
        touched = [result for result in self.results if result["client_fields"] or "ClientWorkItem" in result["added"]]
        if not touched:
            return
        items = {
            str(item.issue_id): item
            for item in ClientWorkItem.objects.select_for_update().filter(issue_id__in=issue_ids)
        }
        # The client may have used what was shared with them
        since = {"created_at__gt": self.change.created_at}
        rounds = ReviewRound.objects.filter(client_item__issue_id__in=issue_ids, **since)
        used = {
            *map(str, rounds.values_list("client_item__issue_id", flat=True)),
            *map(str, public_comments_on(issue_ids).filter(**since).values_list("issue_id", flat=True)),
        }
        taken_back = []
        for result in touched:
            item, issue_id, fields = items.get(result["id"]), result["id"], result["client_fields"]
            if item is None or (item.is_shared and issue_id in used):
                self.kept.add(issue_id)
            elif str(item.id) in result["added"].get("ClientWorkItem", []):
                ClientWorkItem.objects.filter(pk=item.pk).update(deleted_at=timezone.now())
            elif any(plain(getattr(item, key)) != new for key, (_, new) in fields.items()):
                self.kept.add(issue_id)
            else:
                ClientWorkItem.objects.filter(pk=item.pk).update(**{key: old for key, (old, _) in fields.items()})
                taken_back += result["removed"].get("ReviewRound", [])
        if taken_back:
            by_item = {item.id: issue_id for issue_id, item in items.items()}
            self.kept.update(by_item[review.client_item_id] for review in bring_back_rounds(taken_back))

    def restore_lines(self, issue_ids):
        """The line from before, for the ones that still have the new one."""
        touched = [result for result in self.results if result.get("line")]
        if not touched:
            return
        rows = WorkItemService.objects.select_for_update().filter(issue_id__in=issue_ids)
        now_on = {str(issue_id): plain(line_id) for issue_id, line_id in rows.values_list("issue_id", "service_id")}
        old = {result["line"][0] for result in touched} - {None}
        there = set(map(str, Service.objects.filter(id__in=old).values_list("id", flat=True)))
        for result in touched:
            before, after = result["line"]
            if now_on.get(result["id"]) != after or (before and before not in there):
                self.kept.add(result["id"])
            elif before is None:
                forget_line(WorkItemService.objects.filter(issue_id=result["id"]))
            else:
                project_id = self.issues[result["id"]].project_id
                WorkItemService.objects.update_or_create(
                    issue_id=result["id"], defaults={"service_id": before, "project_id": project_id}
                )


# Telling others


def snapshot(issue_ids):
    """What the history and webhooks compare, for each work item."""
    if not issue_ids:
        return {}
    rows = {
        row["id"]: {key: plain(value) for key, value in row.items()}
        for row in Issue.objects.filter(id__in=issue_ids).values("id", "project_id", "state__name", *FIELDS)
    }
    for key, (model, column) in RELATIONS.items():
        for row in rows.values():
            row[key] = []
        pairs = model.objects.filter(issue_id__in=rows).order_by("created_at").values_list("issue_id", column)
        for issue_id, value in pairs:
            rows[issue_id][key].append(str(value))
    return rows


def changed_keys(old, new, keys):
    return [key for key in keys if old[key] != new[key]]


def send_history(change, actor, before, after):
    """Write what changed in the history of each work item, and tell the webhooks, once this is saved."""
    common = {
        "actor_id": str(actor.id),
        "epoch": int(timezone.now().timestamp()),
        # Someone who changes 200 work items doesn't send 200 messages
        "notification": False,
        "origin": change.request.get("origin"),
    }
    # How the names of these fields are in the history
    names = {**{key: key for key in FIELDS}, "people": "assignee_ids", "labels": "label_ids"}
    calls, webhooks, cycles, modules = [], [], defaultdict(list), []
    for issue_id, new in after.items():
        old = before.get(issue_id)
        if old is None:
            continue
        target = {"issue_id": str(issue_id), "project_id": new["project_id"]}
        keys = changed_keys(old, new, names)
        if old["project_id"] != new["project_id"]:
            # A state or label with the same name in another project is no news
            keys = [
                key
                for key in keys
                if key != "labels" and (key != "state_id" or old["state__name"] != new["state__name"])
            ]
        if keys:
            requested = {names[key]: new[key] for key in keys}
            current = {names[key]: old[key] for key in keys}
            calls.append(
                {
                    **target,
                    "type": "issue.activity.updated",
                    "requested_data": json.dumps({**requested, "_source": "bulk"}),
                    "current_instance": json.dumps(current),
                }
            )
        keys = changed_keys(old, new, {**names, "project_id": "project_id"})
        if keys:
            requested, current = ({names.get(key, key): row[key] for key in keys} for row in (new, old))
            webhooks.append((str(issue_id), requested, json.dumps(current)))
        if old["cycle_id"] != new["cycle_id"]:
            pair = (new["project_id"], *(row[0] if row else None for row in (old["cycle_id"], new["cycle_id"])))
            cycles[pair].append(str(issue_id))
        modules += [(target, module_id, True) for module_id in new["modules"] if module_id not in old["modules"]]
        modules += [(target, module_id, False) for module_id in old["modules"] if module_id not in new["modules"]]

    calls += [cycle_activity(*pair, issue_ids) for pair, issue_ids in cycles.items()]
    calls += module_activities(modules)

    def send():
        for call in calls:
            issue_activity.delay(**common, **call)
        for issue_id, requested, current in webhooks:
            model_activity.delay(
                model_name="issue",
                model_id=issue_id,
                requested_data=requested,
                current_instance=current,
                actor_id=str(actor.id),
                slug=change.workspace.slug,
                origin=change.request.get("origin"),
            )

    if calls or webhooks:
        transaction.on_commit(send)


def send_copies(change, actor, issue_ids, verb):
    """The history of copies that were made or taken away, and the webhooks for new ones."""
    if not issue_ids:
        return
    origin = change.request.get("origin")

    def send():
        for issue_id in issue_ids:
            issue_activity.delay(
                type=f"issue.activity.{verb}",
                requested_data=json.dumps({"issue_id": issue_id, "_source": "bulk"}),
                current_instance=None if verb == "created" else "{}",
                issue_id=issue_id,
                project_id=change.request["project_id"],
                actor_id=str(actor.id),
                epoch=int(timezone.now().timestamp()),
                notification=False,
                origin=origin,
                subscriber=False,
            )
            if verb == "created":
                model_activity.delay(
                    model_name="issue",
                    model_id=issue_id,
                    requested_data={},
                    current_instance=None,
                    actor_id=str(actor.id),
                    slug=change.workspace.slug,
                    origin=origin,
                )

    transaction.on_commit(send)


def cycle_activity(project_id, old_id, new_id, issue_ids):
    call = {"issue_id": None, "project_id": project_id}
    if new_id is None:
        data = {"cycle_id": old_id, "issues": issue_ids, "_source": "bulk"}
        return {
            **call,
            "type": "cycle.activity.deleted",
            "requested_data": json.dumps(data),
            "current_instance": None,
        }
    moved = [{"old_cycle_id": old_id, "new_cycle_id": new_id, "issue_id": issue_id} for issue_id in issue_ids]
    added = [{"fields": {"cycle": new_id, "issue": issue_id}} for issue_id in issue_ids]
    return {
        **call,
        "type": "cycle.activity.created",
        "requested_data": json.dumps({"cycles_list": issue_ids, "_source": "bulk"}),
        "current_instance": json.dumps(
            {
                "updated_cycle_issues": moved if old_id else [],
                "created_cycle_issues": json.dumps([] if old_id else added),
            }
        ),
    }


def module_activities(modules):
    names = (
        dict(Module.all_objects.filter(id__in={row[1] for row in modules}).values_list("id", "name")) if modules else {}
    )
    return [
        {
            **target,
            "type": f"module.activity.{'created' if is_new else 'deleted'}",
            "requested_data": json.dumps({"module_id": module_id, "_source": "bulk"}),
            "current_instance": None if is_new else json.dumps({"module_name": names.get(UUID(module_id), "")}),
        }
        for target, module_id, is_new in modules
    ]


def tell_the_team(change):
    """One message to each person about all the work they were given."""
    row_ids = [row_id for result in change.results for row_id in result["added"].get("IssueAssignee", [])]
    copies = [issue_id for result in change.results for issue_id in result["created"]]
    counts = Counter(
        IssueAssignee.objects.filter(Q(id__in=row_ids) | Q(issue_id__in=copies))
        .exclude(assignee_id=change.actor_id)
        .values_list("assignee_id", flat=True)
    )
    for person in User.objects.filter(id__in=counts):
        notify(
            [person],
            workspace=change.workspace,
            module="projects",
            record=change,
            text_key="bulk_changes.notify.assigned",
            params={"count": counts[person.id]},
            url=f"/{change.workspace.slug}/workspace-views/assigned/",
            actor=change.actor,
        )


# Showing it


def settle(change):
    """A change whose worker is gone has stopped. From now on there's time to undo what it did."""
    now = timezone.now()
    if change.state in BUSY and change.updated_at < now - DEAD_AFTER:
        BulkChange.objects.filter(pk=change.pk, state=change.state, updated_at=change.updated_at).update(
            state=BulkChangeState.FAILED,
            error=STOPPED_UNDOING if change.state == BulkChangeState.UNDOING else STOPPED,
            finished_at=now,
            updated_at=now,
        )
        change.refresh_from_db()
    return change


def undo_seconds_left(change):
    if change.state not in (BulkChangeState.DONE, BulkChangeState.FAILED) or not change.results:
        return 0
    return max(0, ceil(UNDO_SECONDS - (timezone.now() - change.finished_at).total_seconds()))


def own_changes(user, slug):
    """Without the ones that closing a project started: those are undone by opening it again."""
    changes = BulkChange.objects.filter(workspace__slug=slug, actor=user)
    return changes.exclude(request__has_key="closing_project").select_related("workspace")


def current_change(user, slug):
    """The change this person is waiting for, or can still undo."""
    change = own_changes(user, slug).first()
    if change is None:
        return None
    settle(change)
    return change if change.state in BUSY or undo_seconds_left(change) else None


def skipped_data(skipped, user):
    """How many were skipped for each reason, with the names of the first ones they can see."""
    ids = defaultdict(list)
    for row in skipped:
        ids[row["reason"]].append(row["id"])
    shown = [row_id for reason, row_ids in ids.items() if reason != "gone" for row_id in row_ids[:SKIPPED_SHOWN]]
    projects = ProjectMember.objects.filter(member=user, is_active=True).values("project_id")
    issues = Issue.objects.filter(id__in=shown, project_id__in=projects).select_related("project") if shown else []
    items = {
        str(issue.id): {
            "id": str(issue.id),
            "key": f"{issue.project.identifier}-{issue.sequence_id}",
            "name": issue.name,
        }
        for issue in issues
    }
    return [
        {
            "reason": reason,
            "count": len(row_ids),
            "items": [items[row_id] for row_id in row_ids[:SKIPPED_SHOWN] if reason != "gone" and row_id in items],
        }
        for reason, row_ids in ids.items()
    ]


def preview_data(handler, planned, skipped, user):
    """What would happen, without changing anything."""
    return {
        "total": len(planned) + len(skipped),
        "will_change": len(planned),
        "skipped": skipped_data(skipped, user),
        **(handler.preview(planned) if planned else {}),
    }


def change_data(change, user):
    return {
        "id": str(change.id),
        "kind": change.kind,
        "state": change.state,
        "total": len({*change.issue_ids, *(row["id"] for row in change.skipped)}),
        "changed": len(change.results),
        "kept": change.kept,
        "error": change.error,
        "undo_seconds_left": undo_seconds_left(change),
        "skipped": skipped_data(change.skipped, user),
    }
