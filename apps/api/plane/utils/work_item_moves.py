# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Copying and moving work items to another project, as kinds of bulk changes.

A move keeps the work item itself, so its comments, files, history and hours come along. What belongs to the
old project (cycles, modules, its own labels and people) stays behind. Work that is for a client never lands
in a project where another client could see it or pay for it.
"""

# Python imports
import json
from collections import Counter, defaultdict
from hashlib import sha256
from uuid import UUID, uuid4

# Third party imports
from bs4 import BeautifulSoup

# Django imports
from django.apps import apps
from django.db import connection, transaction
from django.db.models import Max, Q
from django.utils import timezone

# Module imports
from plane.app.permissions import ROLE
from plane.bgtasks.copy_s3_object import copy_s3_objects_of_description_and_assets, extract_asset_ids
from plane.db.models import (
    BulkChangeKind,
    ClientCompany,
    ClientCompanyProject,
    ClientWorkItem,
    CycleIssue,
    FileAsset,
    Intake,
    IntakeIssue,
    Issue,
    IssueActivity,
    IssueAssignee,
    IssueComment,
    IssueLabel,
    IssueLink,
    IssueRelation,
    IssueSequence,
    IssueSubscriber,
    Label,
    ModuleIssue,
    Notification,
    Project,
    ProjectMember,
    ReviewRound,
    Service,
    State,
    TimeEntry,
    Timer,
    User,
    UserRecentVisit,
    WorkItemService,
)
from plane.db.models.portal import share_new_work
from plane.db.models.time_tracking import hold_project
from plane.utils.budget_lines import forget_line
from plane.utils.bulk_changes import (
    RELATIONS,
    BulkError,
    Plan,
    SetFields,
    Skip,
    as_uuid,
    members_of,
    new_result,
    plain,
)
from plane.utils.client_portal import person_name
from plane.utils.client_sharing import public_comments_on
from plane.utils.time_tracking import ProjectClients, is_workspace_admin
from plane.utils.uuid import convert_uuid_to_integer

# Tables that follow a work item to another project, with how each finds it
MOVES_ALONG = {
    "IssueMention": ["issue"],
    "IssueAssignee": ["issue"],
    "IssueLink": ["issue"],
    "IssueAttachment": ["issue"],
    "IssueActivity": ["issue"],
    "IssueComment": ["issue"],
    "CommentReaction": ["comment__issue"],
    "Description": ["issue_comment_description__issue"],
    "IssueLabel": ["issue"],
    "IssueSubscriber": ["issue"],
    "IssueReaction": ["issue"],
    "IssueVote": ["issue"],
    "IssueVersion": ["issue"],
    "IssueDescriptionVersion": ["issue"],
    "IssueRelation": ["issue"],
    "FileAsset": ["issue", "comment__issue"],
    "IntakeIssue": ["issue"],
    "ClientWorkItem": ["issue"],
    "ReviewRound": ["client_item__issue"],
    "TimeEntry": ["issue"],
    "Timer": ["issue"],
    "WorkItemService": ["issue"],
    # It goes on in the new project, with the work item it copies
    "RepeatRule": ["issue"],
}
# Tables that point at a work item and stay in the old project
STAYS = {
    # Its old number, so nothing else ever gets it
    "IssueSequence",
    # Cycles and modules belong to a project
    "CycleIssue",
    "ModuleIssue",
    # So do milestones
    "MilestoneWorkItem",
    # Notes which copies a rule made, wherever they are now
    "RepeatedWorkItem",
    # Whoever plans decides where someone's time goes. The plan never changes by itself
    "Booking",
    # Not used anymore, or tied to something else in the old project
    "IssueBlocker",
    "DraftIssue",
    "GithubIssueSync",
    "GithubCommentSync",
}
TABLES = {
    name: next(model for model in apps.get_app_config("db").get_models() if model.__name__ == name)
    for name in MOVES_ALONG
}


def bring_along(issue_ids, project):
    """Put everything that belongs to these work items in the project they're in now."""
    # Hours only get another project here. Their line, their date and their approval stay, so nothing locks them
    for name, paths in MOVES_ALONG.items():
        # One path at a time: looking for either of two in one query reads the whole table
        for path in paths:
            TABLES[name].all_objects.filter(**{f"{path}__in": issue_ids}).update(project_id=project.id)
    about_them = {"workspace_id": project.workspace_id, "entity_name": "issue", "entity_identifier__in": issue_ids}
    Notification.objects.filter(**about_them).update(project_id=project.id)
    UserRecentVisit.objects.filter(**about_them).update(project_id=project.id)


def find_target(user, slug, project_id):
    """The project to put work in. The person has to be able to add work there."""
    project = (
        Project.objects.select_related("workspace")
        .filter(pk=as_uuid(project_id), workspace__slug=slug, archived_at__isnull=True)
        .first()
    )
    role = (
        ProjectMember.objects.filter(project=project, member=user, is_active=True)
        .values_list("role", flat=True)
        .first()
        if project
        else None
    )
    if role is None:
        raise BulkError("We couldn't find this project. It may be closed.", status=404)
    if role < ROLE.MEMBER.value and not is_workspace_admin(user, slug):
        raise BulkError("You need to be a member of a project to add work to it.", status=403)
    return project


def clean_to_project(kind, data, issues, user, slug):
    project = find_target(user, slug, data.get("project_id"))
    if kind == BulkChangeKind.MOVE and all(issue.project_id == project.id for issue in issues):
        raise BulkError("They're already in this project.")
    state_id = data.get("state_id")
    if state_id is not None:
        state_id = as_uuid(state_id)
        if not State.objects.filter(pk=state_id, project=project).exists():
            raise BulkError("Pick a state from this project.")
    return {"project_id": str(project.id), "state_id": plain(state_id)}


class ProjectMatch:
    """What a project has for work that comes from elsewhere. Names are compared without looking at case."""

    def __init__(self, project):
        self.project = project
        self.states = {(row.name.lower(), row.group): row for row in State.objects.filter(project=project)}
        self.labels = {row.name.lower(): row for row in Label.objects.filter(project=project)}
        self.members = members_of([project.id])[project.id]
        self.listeners = set(
            ProjectMember.objects.filter(project=project, is_active=True).values_list("member_id", flat=True)
        )

    def state_for(self, issue):
        if issue.project_id == self.project.id:
            return issue.state
        return self.states.get((issue.state.name.lower(), issue.state.group)) if issue.state else None

    def label_for(self, label):
        """The label itself when it's for the whole workspace, else the one with the same name."""
        if label.project_id in (None, self.project.id):
            return label
        return self.labels.get(label.name.lower())


class ToProject(SetFields):
    """What copying and moving have in common: matching, and counting what stays behind."""

    def __init__(self, request, actor):
        super().__init__({}, actor)
        self.request = request
        self.target = Project.objects.select_related("workspace").get(pk=request["project_id"])
        self.state = State.objects.get(pk=request["state_id"]) if request["state_id"] else None
        # The work items that go together. Links between them stay
        self.moving = set()

    def load(self, issues):
        # A project that's being closed right now is finished first, and refused below
        hold_project(self.target.id)
        try:
            find_target(self.actor, self.target.workspace.slug, self.target.id)
            self.is_open = True
        except BulkError:
            self.is_open = False
        self.match = ProjectMatch(self.target)
        self.ids = [issue.id for issue in issues]
        self.rows = {}
        for key, (model, column) in RELATIONS.items():
            self.rows[key] = defaultdict(dict)
            rows = model.objects.filter(issue_id__in=self.ids).values_list("issue_id", column, "id")
            for issue_id, value, row_id in rows:
                self.rows[key][issue_id].setdefault(value, []).append(row_id)
        label_ids = {label_id for values in self.rows["labels"].values() for label_id in values}
        self.labels = {label.id: label for label in Label.objects.filter(id__in=label_ids)}
        links = ClientCompanyProject.objects.filter(project=self.target, company__deleted_at__isnull=True)
        self.linked = set(links.values_list("company_id", flat=True))
        self.items = {
            item.issue_id: item
            for item in ClientWorkItem.objects.filter(issue_id__in=self.ids, company__deleted_at__isnull=True)
        }
        self.commented = set(public_comments_on(self.ids).order_by().values_list("issue_id", flat=True).distinct())

    def plan(self, issue):
        if not self.is_open:
            raise Skip("no_access")
        self.check(issue)
        plan = Plan({"state": self.match.state_for(issue) or self.state})
        plan.remove = {
            "people": [
                row_id
                for user_id, row_ids in self.rows["people"][issue.id].items()
                if user_id not in self.match.members
                for row_id in row_ids
            ]
        }
        labels = {label_id: self.match.label_for(self.labels[label_id]) for label_id in self.known_labels(issue)}
        plan.labels = {label_id: label for label_id, label in labels.items() if label}
        plan.lost_labels = [self.labels[label_id].name for label_id, label in labels.items() if label is None]
        return plan

    def known_labels(self, issue):
        return [label_id for label_id in self.rows["labels"][issue.id] if label_id in self.labels]

    def check(self, issue):
        """Raise ``Skip`` for a work item that has to stay where it is."""

    def check_request(self, planned):
        if any(plan.fields["state"] is None for _, plan in planned):
            raise BulkError("Pick a state for the work items that don't have a match.")

    # What doesn't come along

    def ties(self, issues):
        """Links to work that stays: work items that lose their parent, sub-items that do, and relations."""
        ids = {issue.id for issue in issues}
        together = ids | self.moving

        def stays(other_id, project_id):
            return other_id not in together and project_id != self.target.id

        parent_ids = {issue.parent_id for issue in issues if issue.parent_id}
        projects = dict(Issue.all_objects.filter(id__in=parent_ids).values_list("id", "project_id"))
        parents = {
            issue.id for issue in issues if issue.parent_id and stays(issue.parent_id, projects.get(issue.parent_id))
        }
        children = [
            (child_id, parent_id)
            for child_id, parent_id, project_id in Issue.objects.filter(parent_id__in=ids).values_list(
                "id", "parent_id", "project_id"
            )
            if stays(child_id, project_id)
        ]
        relations = {}
        rows = IssueRelation.objects.filter(Q(issue_id__in=ids) | Q(related_issue_id__in=ids)).values_list(
            "id", "issue_id", "issue__project_id", "related_issue_id", "related_issue__project_id"
        )
        for row_id, issue_id, project_id, related_id, related_project_id in rows:
            if issue_id in ids and stays(related_id, related_project_id):
                relations[row_id] = issue_id
            elif related_id in ids and stays(issue_id, project_id):
                relations[row_id] = related_id
        return parents, children, relations

    def left_behind(self, issues):
        parents, children, relations = self.ties(issues)
        return {"relations": len(relations), "parents": len(parents), "sub_items": len(children)}

    def preview(self, planned):
        issues = [issue for issue, _ in planned]
        self.moving = {issue.id for issue in issues}
        unmatched = Counter(
            issue.state.name if issue.state else "" for issue in issues if self.match.state_for(issue) is None
        )
        labels = Counter(name for _, plan in planned for name in plan.lost_labels)
        lost_people = Counter(
            user_id
            for issue in issues
            for user_id in self.rows["people"][issue.id]
            if user_id not in self.match.members
        )
        names = {user.id: person_name(user) for user in User.objects.filter(id__in=lost_people)}
        is_elsewhere = [issue for issue in issues if issue.project_id != self.target.id]
        return {
            "needs_state": bool(unmatched),
            "states_without_match": counted(unmatched),
            "left_behind": {
                "labels": counted(labels),
                "people": counted(Counter({names[user_id]: count for user_id, count in lost_people.items()})),
                **self.left_behind(issues),
                "cycles": sum(1 for issue in issues if self.rows["cycle_id"][issue.id]),
                "modules": sum(1 for issue in issues if self.rows["modules"][issue.id]),
                "estimates": sum(1 for issue in is_elsewhere if issue.estimate_point_id),
            },
            "shown_to": self.shown_to(issues),
        }

    def new_client(self):
        """The client who sees all new work in the target project, see ``share_new_work``."""
        if len(self.linked) != 1:
            return None
        return ClientCompany.objects.filter(id__in=self.linked, shares_new_work=True, archived_at__isnull=True).first()

    def shown_to(self, issues):
        company = self.new_client()
        if company is None:
            return None
        shown = self.newly_shown(issues, company)
        return {"name": company.name, "count": len(shown)} if shown else None

    def newly_shown(self, issues, company):
        raise NotImplementedError


def counted(counter):
    return [{"name": name, "count": count} for name, count in sorted(counter.items())]


class MoveToProject(ToProject):
    def load(self, issues):
        super().load(issues)
        self.with_hours = {
            *TimeEntry.objects.filter(issue_id__in=self.ids).values_list("issue_id", flat=True),
            *Timer.objects.filter(issue_id__in=self.ids).values_list("issue_id", flat=True),
        }
        self.clients = ProjectClients(self.target.workspace.slug) if self.with_hours else None

    def check(self, issue):
        if issue.project_id == self.target.id:
            raise Skip("unchanged")
        item = self.items.get(issue.id)
        if item and item.company_id not in self.linked:
            raise Skip("client_elsewhere")
        if issue.id in self.with_hours:
            company_id = item.company_id if item else None
            before, after = (
                self.clients.client_id(company_id, project_id) for project_id in (issue.project_id, self.target.id)
            )
            if before != after:
                raise Skip("hours_elsewhere")

    def newly_shown(self, issues, company):
        ids = {issue.id for issue in issues}
        shown = {item.issue_id for item in self.items.values() if item.is_shared and item.company_id == company.id}
        new = []
        for issue in issues:
            if issue.id in self.items or issue.id in self.commented:
                continue
            if issue.parent_id in ids and issue.parent_id not in shown:
                continue
            shown.add(issue.id)
            new.append(issue.id)
        return new

    def apply(self, planned):
        issues = [issue for issue, _ in planned]
        old_keys = {issue.id: f"{issue.project.identifier}-{issue.sequence_id}" for issue in issues}
        results = [new_result(issue) for issue in issues]
        by_id = {issue.id: result for issue, result in zip(issues, results)}
        self.cut_ties(issues, by_id)
        self.save_issues(planned, by_id)
        self.leave_rows(planned, by_id)
        for issue in issues:
            by_id[issue.id]["client"] = plain(self.items[issue.id].company_id) if issue.id in self.items else None
        intakes = self.move_requests(by_id)
        bring_along(self.ids, self.target)
        for issue_id, line_id in leave_lines(self.ids, self.target.id):
            by_id[issue_id]["left_line"] = str(line_id)
        for intake_id, issue_id in intakes:
            by_id[issue_id]["intake_id"] = plain(intake_id)
        self.add_labels(planned, by_id)
        self.show_to_client(issues, by_id)
        write_moves(issues, old_keys, self.actor)
        return results

    def cut_ties(self, issues, by_id):
        parents, children, relations = self.ties(issues)
        for issue in issues:
            if issue.id in parents:
                by_id[issue.id]["fields"]["parent_id"] = [plain(issue.parent_id), None]
                issue.parent = None
        for child_id, parent_id in children:
            by_id[parent_id].setdefault("cut", []).append(str(child_id))
        if children:
            Issue.objects.filter(id__in=[child_id for child_id, _ in children]).update(parent=None)
        for row_id, issue_id in relations.items():
            by_id[issue_id]["removed"].setdefault("IssueRelation", []).append(str(row_id))
        if relations:
            IssueRelation.objects.filter(id__in=relations).update(deleted_at=timezone.now())

    def save_issues(self, planned, by_id):
        """Give each work item its new project, number and state."""
        now, sequence = timezone.now(), self.next_number()
        rows = []
        for number, (issue, plan) in enumerate(planned, start=sequence):
            state, fields = plan.fields["state"], by_id[issue.id]["fields"]
            if state is None:
                raise BulkError("Pick a state for the work items that don't have a match.")
            completed_at = issue.completed_at
            if state.group != "completed":
                completed_at = None
            elif completed_at is None:
                completed_at = now
            after = {
                "project_id": self.target.id,
                "sequence_id": number,
                "state_id": state.id,
                "estimate_point_id": None,
                "completed_at": completed_at,
            }
            for key, value in after.items():
                if getattr(issue, key) != value or key in ("completed_at", "sequence_id"):
                    fields[key] = [plain(getattr(issue, key)), plain(value)]
                    setattr(issue, key, value)
            issue.project, issue.state = self.target, state
            issue.updated_by_id, issue.updated_at = self.actor.id, now
            rows.append(
                IssueSequence(
                    issue=issue,
                    sequence=number,
                    project=self.target,
                    workspace_id=issue.workspace_id,
                    created_by_id=self.actor.id,
                )
            )
        Issue.objects.bulk_update(
            [issue for issue, _ in planned],
            ["project", "sequence_id", "state", "parent", "estimate_point", "completed_at", "updated_by", "updated_at"],
        )
        IssueSequence.objects.bulk_create(rows)

    def next_number(self):
        """The first free number of the target. Locked the same way as in ``Issue.save``."""
        with connection.cursor() as cursor:
            cursor.execute("SELECT pg_advisory_xact_lock(%s)", [convert_uuid_to_integer(self.target.id)])
        return (IssueSequence.objects.filter(project=self.target).aggregate(last=Max("sequence"))["last"] or 0) + 1

    def leave_rows(self, planned, by_id):
        """Take away what only means something in the old project."""
        gone = defaultdict(list)
        for issue, plan in planned:
            lost = {
                IssueAssignee: plan.remove["people"],
                IssueLabel: [
                    row_id
                    for label_id, row_ids in self.rows["labels"][issue.id].items()
                    if label_id not in plan.labels or plan.labels[label_id].id != label_id
                    for row_id in row_ids
                ],
                CycleIssue: [row_id for row_ids in self.rows["cycle_id"][issue.id].values() for row_id in row_ids],
                ModuleIssue: [row_id for row_ids in self.rows["modules"][issue.id].values() for row_id in row_ids],
            }
            for model, row_ids in lost.items():
                if row_ids:
                    gone[model] += row_ids
                    by_id[issue.id]["removed"][model.__name__] = [str(row_id) for row_id in row_ids]
        subscribers = IssueSubscriber.objects.filter(issue_id__in=self.ids).exclude(
            subscriber_id__in=self.match.listeners
        )
        for row_id, issue_id in subscribers.values_list("id", "issue_id"):
            gone[IssueSubscriber].append(row_id)
            by_id[issue_id]["removed"].setdefault("IssueSubscriber", []).append(str(row_id))
        now = timezone.now()
        for model, row_ids in gone.items():
            model.objects.filter(id__in=row_ids).update(deleted_at=now)

    def add_labels(self, planned, by_id):
        rows = []
        for issue, plan in planned:
            wanted = {label.id for label_id, label in plan.labels.items() if label.id != label_id}
            new = [self.row(IssueLabel, issue, label_id=label_id) for label_id in wanted]
            if new:
                rows += new
                by_id[issue.id]["added"]["IssueLabel"] = [str(row.id) for row in new]
        IssueLabel.objects.bulk_create(rows)

    def move_requests(self, by_id):
        """Requests go to the Intake of the other project. Returns where each was."""
        rows = list(IntakeIssue.objects.filter(issue_id__in=self.ids).values_list("intake_id", "issue_id"))
        if rows:
            # Without switching Intake on: these were accepted already
            intake = Intake.objects.filter(project=self.target).order_by("-is_default").first()
            if intake is None:
                intake = Intake(name=f"{self.target.name} Intake", project=self.target, is_default=True)
                intake.save(disable_auto_set_user=True)
            IntakeIssue.objects.filter(issue_id__in=self.ids).update(intake=intake)
        return rows

    def show_to_client(self, issues, by_id):
        if self.new_client() is None:
            return
        for issue in issues:
            # Public comments were for someone else, so the team decides about this one
            if issue.id not in self.items and issue.id not in self.commented:
                share_new_work(issue)
        for row_id, issue_id in ClientWorkItem.objects.filter(issue_id__in=self.ids).values_list("id", "issue_id"):
            if issue_id not in self.items:
                by_id[issue_id]["added"]["ClientWorkItem"] = [str(row_id)]

    def finish(self, results):
        """Cut the links to work that was meant to come along and couldn't."""
        by_id = {UUID(result["id"]): result for result in results}
        self.moving = set()
        parents, children, relations = self.ties(list(Issue.objects.filter(id__in=by_id)))
        for issue in Issue.objects.filter(id__in=parents):
            by_id[issue.id]["fields"]["parent_id"] = [plain(issue.parent_id), None]
        Issue.objects.filter(id__in=[*parents, *(child_id for child_id, _ in children)]).update(parent=None)
        for child_id, parent_id in children:
            by_id[parent_id].setdefault("cut", []).append(str(child_id))
        for row_id, issue_id in relations.items():
            by_id[issue_id]["removed"].setdefault("IssueRelation", []).append(str(row_id))
        IssueRelation.objects.filter(id__in=relations).update(deleted_at=timezone.now())


def foreign_lines(issue_ids, project_id):
    """Rows of these work items with a line of a budget that's for another project, or for a client who isn't in this
    one."""
    clients = ClientCompanyProject.objects.filter(project_id=project_id).values("company_id")
    fits = Q(service__budget__project_id=project_id) | Q(
        service__budget__project__isnull=True, service__budget__client_id__in=clients
    )
    return WorkItemService.objects.filter(issue_id__in=issue_ids, service__isnull=False).exclude(fits)


def leave_lines(issue_ids, project_id):
    """Take those lines off. Hours that were planned stay. Answers which line each work item had."""
    rows = foreign_lines(issue_ids, project_id)
    left = list(rows.values_list("issue_id", "service_id"))
    if left:
        forget_line(rows)
    return left


def write_moves(issues, old_keys, actor):
    """Say in the history where a work item came from."""
    now = timezone.now()
    IssueActivity.objects.bulk_create(
        [
            IssueActivity(
                issue=issue,
                project_id=issue.project_id,
                workspace_id=issue.workspace_id,
                actor=actor,
                verb="updated",
                field="project",
                old_value=old_keys[issue.id],
                new_value=f"{issue.project.identifier}-{issue.sequence_id}",
                comment="moved the work item from",
                epoch=int(now.timestamp()),
            )
            for issue in issues
        ]
    )


class CopyToProject(ToProject):
    """New work items with the same content. Comments, files, hours and the client stay with the old ones."""

    def newly_shown(self, issues, company):
        return issues

    def left_behind(self, issues):
        # A copy starts on its own, whatever else is copied along with it
        ids = [issue.id for issue in issues]
        relations = IssueRelation.objects.filter(Q(issue_id__in=ids) | Q(related_issue_id__in=ids))
        return {
            "relations": relations.count(),
            "parents": sum(1 for issue in issues if issue.parent_id),
            "sub_items": Issue.objects.filter(parent_id__in=ids).count(),
        }

    def apply(self, planned):
        links = defaultdict(list)
        for link in IssueLink.objects.filter(issue_id__in=self.ids).order_by("created_at"):
            links[link.issue_id].append(link)
        rows, results = defaultdict(list), []
        lines, foreign = {}, set(foreign_lines(self.ids, self.target.id).values_list("id", flat=True))
        for row in WorkItemService.objects.filter(issue_id__in=self.ids):
            line_id = None if row.id in foreign else row.service_id
            if line_id or row.planned_minutes:
                lines[row.issue_id] = {"service_id": line_id, "planned_minutes": row.planned_minutes}
        for issue, plan in planned:
            copy = self.copy(issue, plan.fields["state"])
            people = [user_id for user_id in self.rows["people"][issue.id] if user_id in self.match.members]
            rows[IssueAssignee] += [self.row(IssueAssignee, copy, assignee_id=user_id) for user_id in people]
            label_ids = {label.id for label in plan.labels.values()}
            rows[IssueLabel] += [self.row(IssueLabel, copy, label_id=label_id) for label_id in label_ids]
            rows[IssueLink] += [
                self.row(IssueLink, copy, title=link.title, url=link.url, metadata=link.metadata)
                for link in links[issue.id]
            ]
            if issue.id in lines:
                rows[WorkItemService].append(self.row(WorkItemService, copy, **lines[issue.id]))
            results.append({**new_result(issue), "created": [str(copy.id)]})
        for model, new in rows.items():
            model.objects.bulk_create(new)
        fresh = fingerprints([result["created"][0] for result in results])
        for result in results:
            result["copy"] = fresh[UUID(result["created"][0])]
        return results

    def copy(self, issue, state):
        if state is None:
            raise BulkError("Pick a state for the work items that don't have a match.")
        is_same = issue.project_id == self.target.id
        pictures = extract_asset_ids(issue.description_html, "image-component")
        copy = Issue(
            id=uuid4(),
            project=self.target,
            workspace_id=issue.workspace_id,
            name=issue.name,
            description_html=issue.description_html,
            # With pictures these are made again, from the text that has the new pictures in it
            description_json={} if pictures else issue.description_json,
            description_binary=None if pictures else issue.description_binary,
            priority=issue.priority,
            start_date=issue.start_date,
            target_date=issue.target_date,
            state=state,
            estimate_point_id=issue.estimate_point_id if is_same else None,
            created_by_id=self.actor.id,
        )
        copy.save(disable_auto_set_user=True)
        if pictures:
            args = {
                "entity_name": "ISSUE",
                "entity_identifier": str(copy.id),
                "project_id": str(issue.project_id),
                "slug": self.target.workspace.slug,
                "user_id": str(self.actor.id),
                "target_project_id": str(self.target.id),
            }
            transaction.on_commit(lambda: copy_s3_objects_of_description_and_assets.delay(**args))
        return copy


# Undoing it


def fingerprints(issue_ids):
    """``{id: text}`` that is different once someone changed a work item, or put something in it."""
    fields = (
        "name", "priority", "start_date", "target_date", "state_id", "estimate_point_id", "parent_id", "project_id",
        "archived_at",
    )  # fmt: skip
    found = {}
    for row in Issue.objects.filter(id__in=issue_ids).values("id", "description_html", *fields):
        found[row["id"]] = {
            "fields": [row[key] for key in fields],
            "description": without_pictures(row["description_html"]),
        }
    attached = FileAsset.objects.filter(
        entity_type=FileAsset.EntityTypeContext.ISSUE_ATTACHMENT, is_uploaded=True, is_deleted=False
    )
    parts = {
        "people": (IssueAssignee.objects, "issue_id", ["assignee_id"]),
        "labels": (IssueLabel.objects, "issue_id", ["label_id"]),
        "links": (IssueLink.objects, "issue_id", ["url", "title"]),
        "cycles": (CycleIssue.objects, "issue_id", ["cycle_id"]),
        "modules": (ModuleIssue.objects, "issue_id", ["module_id"]),
        "relations": (IssueRelation.objects, "issue_id", ["related_issue_id"]),
        "related": (IssueRelation.objects, "related_issue_id", ["issue_id"]),
        "files": (attached, "issue_id", ["id"]),
        "sub_items": (Issue.objects, "parent_id", ["id"]),
        "client": (ClientWorkItem.objects, "issue_id", ["company_id", "is_shared"]),
        "hours": (WorkItemService.objects, "issue_id", ["service_id", "planned_minutes"]),
    }
    for name, (rows, column, values) in parts.items():
        for issue_id, *value in rows.filter(**{f"{column}__in": issue_ids}).values_list(column, *values):
            if issue_id in found:
                found[issue_id].setdefault(name, []).append(sorted(map(str, value)))
    return {
        issue_id: sha256(
            json.dumps({key: sorted(row[key]) if key in parts else row[key] for key in row}, default=str).encode()
        ).hexdigest()
        for issue_id, row in found.items()
    }


def without_pictures(html):
    """The pictures of a copy are made again after it's saved, which gives them another id."""
    if "image-component" not in (html or ""):
        return html
    soup = BeautifulSoup(html, "html.parser")
    for picture in soup.find_all("image-component"):
        del picture["src"]
    return str(soup)


def copies_to_keep(made):
    """Copies someone used or changed already. ``made`` has what each looked like when it was made."""
    issue_ids = list(made)
    now = fingerprints(issue_ids)
    return {
        *(issue_id for issue_id in issue_ids if now.get(issue_id) != made[issue_id]),
        *TimeEntry.objects.filter(issue_id__in=issue_ids).values_list("issue_id", flat=True),
        *Timer.objects.filter(issue_id__in=issue_ids).values_list("issue_id", flat=True),
        *IssueComment.objects.filter(issue_id__in=issue_ids).values_list("issue_id", flat=True),
        *ReviewRound.objects.filter(client_item__issue_id__in=issue_ids).values_list(
            "client_item__issue_id", flat=True
        ),
    }


class MoveBack:
    """The part of undoing a move that comes before and after putting the fields back."""

    def __init__(self, change, results, issues, actor):
        self.change, self.actor = change, actor
        self.results = {UUID(result["id"]): result for result in results}
        self.issues = {issue.id: issue for issue in issues.values() if issue.id in self.results}
        self.old_projects = {}
        for project_id in {result["fields"]["project_id"][0] for result in results}:
            try:
                project = find_target(actor, change.workspace.slug, project_id)
            except BulkError:
                # Closed, or this person can't add work there anymore
                continue
            self.old_projects[project.id] = project

    def old_project(self, issue_id):
        return self.old_projects.get(UUID(self.results[issue_id]["fields"]["project_id"][0]))

    def staying(self):
        """Work items that have to stay in the new project, because of what happened there since."""
        ids = list(self.issues)
        items = {item.issue_id: item for item in ClientWorkItem.objects.filter(issue_id__in=ids)}
        since = {"created_at__gt": self.change.created_at}
        used = {
            *public_comments_on(ids).filter(**since).values_list("issue_id", flat=True),
            *ReviewRound.objects.filter(client_item__issue_id__in=ids, **since).values_list(
                "client_item__issue_id", flat=True
            ),
        }
        with_hours = {
            *TimeEntry.objects.filter(issue_id__in=ids).values_list("issue_id", flat=True),
            *Timer.objects.filter(issue_id__in=ids).values_list("issue_id", flat=True),
        }
        clients = ProjectClients(self.change.workspace.slug)
        stay = set()
        for issue_id, issue in self.issues.items():
            result, item, project = self.results[issue_id], items.get(issue_id), self.old_project(issue_id)
            if project is None or str(issue.project_id) != result["fields"]["project_id"][1]:
                stay.add(issue_id)
                continue
            is_ours = item and str(item.id) in result["added"].get("ClientWorkItem", [])
            company_id = item.company_id if item and not is_ours else None
            if (is_ours and issue_id in used) or plain(company_id) != result["client"]:
                stay.add(issue_id)
            elif issue_id in with_hours:
                before = clients.client_id(item.company_id if item else None, issue.project_id)
                if before != clients.client_id(company_id, project.id):
                    stay.add(issue_id)
        return stay

    def finish(self, moved):
        """Everything of these work items goes back too. Returns those that lost something on the way."""
        by_project, old_keys = defaultdict(list), {}
        for issue_id in moved:
            issue, project = self.issues[issue_id], self.old_project(issue_id)
            by_project[project.id].append(issue_id)
            new_number = self.results[issue_id]["fields"]["sequence_id"][1]
            old_keys[issue_id] = f"{self.target_key(issue_id)}-{new_number}"
            issue.project = project
        lost = set()
        for project_id, issue_ids in by_project.items():
            bring_along(issue_ids, self.old_projects[project_id])
            lost |= self.drop_foreign(issue_ids, project_id)
            leave_lines(issue_ids, project_id)
        self.bring_back_lines(moved)
        for issue_id in moved:
            result = self.results[issue_id]
            if "intake_id" in result:
                IntakeIssue.objects.filter(issue_id=issue_id).update(intake_id=result["intake_id"])
            if result.get("cut"):
                Issue.objects.filter(
                    id__in=result["cut"], parent__isnull=True, project_id=self.old_project(issue_id).id
                ).update(parent_id=issue_id)
        write_moves([self.issues[issue_id] for issue_id in moved], old_keys, self.actor)
        return lost

    def bring_back_lines(self, moved):
        lines = {
            issue_id: self.results[issue_id]["left_line"]
            for issue_id in moved
            if self.results[issue_id].get("left_line")
        }
        there = set(
            Service.objects.filter(id__in=lines.values(), budget__deleted_at__isnull=True).values_list("id", flat=True)
        )
        for issue_id, line_id in lines.items():
            if UUID(line_id) in there:
                WorkItemService.objects.update_or_create(
                    issue_id=issue_id,
                    defaults={"service_id": line_id, "project_id": self.old_project(issue_id).id},
                )

    def target_key(self, issue_id):
        target_id = self.results[issue_id]["fields"]["project_id"][1]
        if not hasattr(self, "keys"):
            self.keys = {}
        if target_id not in self.keys:
            self.keys[target_id] = Project.all_objects.get(pk=target_id).identifier
        return self.keys[target_id]

    def drop_foreign(self, issue_ids, project_id):
        """A label, cycle or module of the other project has no place here."""
        lost = set()
        for model, name in ((IssueLabel, "label"), (CycleIssue, "cycle"), (ModuleIssue, "module")):
            rows = model.objects.filter(issue_id__in=issue_ids, **{f"{name}__project__isnull": False}).exclude(
                **{f"{name}__project_id": project_id}
            )
            found = list(rows.values_list("id", "issue_id"))
            if found:
                model.objects.filter(id__in=[row_id for row_id, _ in found]).update(deleted_at=timezone.now())
                lost.update(issue_id for _, issue_id in found)
        return lost


def restore_relations(results):
    row_ids = [row_id for result in results for row_id in result["removed"].get("IssueRelation", [])]
    for row in IssueRelation.all_objects.filter(id__in=row_ids, deleted_at__isnull=False):
        same = IssueRelation.objects.filter(issue_id=row.issue_id, related_issue_id=row.related_issue_id)
        if not same.exists():
            IssueRelation.all_objects.filter(pk=row.pk).update(deleted_at=None)


def part_ways(kept_ids, other_ids, target_id):
    """Cut the links between work that stayed in the new project and work that went back."""
    Issue.objects.filter(project_id=target_id, parent_id__in=other_ids).update(parent=None)
    Issue.objects.filter(id__in=other_ids, parent__project_id=target_id).update(parent=None)
    if not kept_ids:
        return
    # Someone may have moved those on to a third project
    Issue.objects.filter(id__in=kept_ids, parent_id__in=other_ids).update(parent=None)
    Issue.objects.filter(id__in=other_ids, parent_id__in=kept_ids).update(parent=None)
    IssueRelation.objects.filter(
        Q(issue_id__in=kept_ids, related_issue_id__in=other_ids)
        | Q(issue_id__in=other_ids, related_issue_id__in=kept_ids)
    ).update(deleted_at=timezone.now())
