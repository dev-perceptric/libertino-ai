# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""How a module describes its records to the rules: what starts a rule, what it can look at and say.

A part is a module with ``abouts``, ``triggers`` and ``recipes``. To add one, write the file and add its path to
``PARTS``. The engine, the API and the builder read everything from here.
"""

# Python imports
from collections.abc import Callable
from dataclasses import dataclass, field
from datetime import datetime
from functools import cached_property
from typing import Any
from zoneinfo import ZoneInfo

# Django imports
from django.conf import settings
from django.db.models import Exists, OuterRef, Q

# Module imports
from plane.app.permissions import ROLE
from plane.db.models import (
    ClientCompany,
    ClientCompanyProject,
    ClientWorkItem,
    IssueAssignee,
    IssueLabel,
    ModuleIssue,
    Profile,
    ProjectMember,
    User,
    WorkspaceMember,
)
from plane.utils.automations.languages import choice_name, short_date
from plane.utils.client_portal import person_name
from plane.utils.time_tracking import ProjectClients, team_project_ids, work_item_client

CLOSED_GROUPS = ("completed", "cancelled")
STATE_GROUPS = ("backlog", "unstarted", "started", "completed", "cancelled")
PRIORITIES = ("urgent", "high", "medium", "low", "none")


@dataclass
class Ctx:
    """Whose eyes a rule looks through, and when."""

    workspace: Any
    owner: Any
    now: datetime
    # What changed in the event that started the rule: [{field, old, new}]
    changes: list = field(default_factory=list)
    actor_id: str | None = None
    # The one record a run is about
    record_id: Any = None

    @property
    def slug(self):
        return self.workspace.slug

    @cached_property
    def tz(self):
        return ZoneInfo(self.workspace.timezone)

    @cached_property
    def today(self):
        return self.now.astimezone(self.tz).date()

    @cached_property
    def language(self):
        """What the owner writes in, so dates and choices in a text fit the rest of it."""
        return Profile.objects.filter(user=self.owner).values_list("language", flat=True).first() or "en"

    @cached_property
    def clients(self):
        return ProjectClients(self.slug)

    def rows(self, about):
        """The records of this kind the owner can open."""
        known = self.__dict__.setdefault("_rows", {})
        if about.key not in known:
            known[about.key] = about.rows(self.owner, self.slug)
        return known[about.key]


@dataclass(frozen=True)
class Field:
    key: str
    # ids | choice | text | number | date | yes_no
    kind: str
    path: str = ""
    # For fields without a plain column. ids: match(ids, ctx) -> Q, where no ids means "has none". yes_no: match(ctx).
    # number: match(op, value, ctx), where op is "is", "more", "less" or "empty"
    match: Callable | None = None
    # What the ids belong to: project, client, person, state, label, module
    of: str = ""
    choices: tuple = ()
    # show(record, ctx) -> str, for the reason a rule was skipped. A day as 2026-12-22 and a choice as its key: the app
    # writes those out. Whoever sees the rule reads it, so nothing goes here that only some of them can open
    show: Callable | None = None
    # Holds a time, so a day starts and ends with the workspace's timezone
    is_moment: bool = False
    # Whether "changed from" and "changed to" make sense
    can_change: bool = False
    # Its values belong to one project
    one_project: bool = False
    is_money: bool = False
    # Empty: offered for every trigger about this kind of record
    triggers: tuple = ()


@dataclass(frozen=True)
class Word:
    """Something a message can fill in. ``value(record, ctx) -> str``."""

    key: str
    value: Callable
    for_client: bool = False
    is_money: bool = False
    # It names things that not everyone can open: ``value(record, ctx, readers)``
    by_reader: bool = False
    triggers: tuple = ()


@dataclass(frozen=True)
class Trigger:
    key: str
    # The kind of record a rule with this trigger is about
    about: str
    # The events it listens to: (record type, verb)
    listens: tuple = ()
    # find(event, changes, ctx) -> (record id, changes), or None when the event isn't meant
    find: Callable = lambda event, changes, ctx: (event["record_id"], changes)
    # For triggers that wait or pass a number: over(trigger data, ctx) -> Q, true while a record is over the line
    over: Callable | None = None
    # looks_at(trigger data, ctx) -> Q, for records that can be neither over the line nor back, such as finished ones.
    # Those it leaves out keep their mark
    looks_at: Callable | None = None
    # The first hour of the day it looks
    from_hour: int = 0
    # What it needs to know: days, clock
    needs: tuple = ()
    # The fields "changes" can be limited to
    watches: tuple = ()
    # That it started gives an amount away, so only people who see all of them may know of the rule and what it did
    is_money: bool = False
    # Steps that make no sense after it
    leaves_out: tuple = ()


@dataclass(frozen=True)
class Recipe:
    """A ready-made rule with a few blanks. ``own_text`` marks texts that are written in the reader's language."""

    key: str
    trigger: dict
    actions: tuple
    conditions: dict = field(default_factory=lambda: {"join": "all", "items": []})
    # What someone fills in, and where it goes: {name: (path, ...)}
    blanks: dict = field(default_factory=dict)
    # Modules it needs besides the one its records belong to
    modules: tuple = ()


def own_text(recipe, name="text"):
    return {"key": f"automation_rules.recipes.{recipe}.{name}"}


def all_of(*items):
    """Conditions that all have to be true: ``(field, op, value)``."""
    return {"join": "all", "items": [{"field": key, "op": op, "value": value} for key, op, value in items]}


def on_the_clock(every, about, conditions, *, weekday=0, day=1, send="each"):
    clock = {"every": every, "weekday": weekday, "day": day, "time": "09:00"}
    return {"key": "clock", "clock": clock, "each": {"about": about, "conditions": conditions, "as": send}}


class About:
    """A kind of record rules can be about."""

    key = ""
    # Part of this module: without it nothing about these records is offered
    module = ""
    fields = []
    words = []
    # Relative people, by the keys of ``people.ROLES``
    roles = ()
    actions = ("tell", "make_work_item")
    # Whether a rule on the clock can go through them
    can_list = False
    project_path = "project_id"
    # False: a run about one is only for people who can open that record, as there's no project to tell
    has_project = True

    def base(self, slug):
        """Every live record of the workspace."""
        raise NotImplementedError

    def rows(self, user, slug):
        """The records this person can open, in projects where they're on the team."""
        return self.base(slug).filter(**{f"{self.project_path}__in": team_project_ids(user, slug)})

    def in_projects(self, rows, project_ids):
        return rows.filter(**{f"{self.project_path}__in": project_ids})

    def project(self, record):
        return record.project

    def project_ids(self, record):
        """Where the record lives, for rules that work in some projects."""
        return {str(self.project(record).id)}

    def client(self, record, ctx):
        return None

    def work_item(self, record):
        return None

    def name(self, record):
        return record.name

    def url(self, record, slug):
        raise NotImplementedError

    def client_url(self, record, slug):
        """Where the record is on the client's side."""
        return f"/portal/{slug}/"

    def search(self, rows, text):
        return rows.filter(name__icontains=text)

    def readers(self, record, user_ids, slug):
        """Which of these people can open the record. The same answer as ``rows``, for many people at once."""
        project = self.project(record)
        if project is None:
            return set(on_team(slug).filter(member_id__in=user_ids).values_list("member_id", flat=True))
        return {user_id for _, user_id in on_projects([project.id], user_ids, slug)}

    def field(self, key):
        return next((item for item in self.fields if item.key == key), None)


def on_team(slug):
    return WorkspaceMember.objects.filter(
        workspace__slug=slug, role__gte=ROLE.MEMBER.value, is_active=True, member__is_active=True
    )


def on_projects(project_ids, user_ids, slug):
    """``{(project id, user id)}`` of who is on the team of which project. As ``team_project_ids``, for many at once."""
    admins = on_team(slug).filter(role=ROLE.ADMIN.value, member_id=OuterRef("member_id"))
    return set(
        ProjectMember.objects.filter(project__in=project_ids, member_id__in=user_ids, is_active=True)
        .filter(Q(role__gte=ROLE.MEMBER.value) | Exists(admins))
        .values_list("project_id", "member_id")
    )


def open_to_all(project_ids, user_ids, slug):
    """The projects that every one of these people is on."""
    user_ids = set(user_ids)
    found = on_projects(project_ids, user_ids, slug)
    return {project_id for project_id in project_ids if all((project_id, user_id) in found for user_id in user_ids)}


def team_ids(project):
    """Everyone who works in this project."""
    return set(
        ProjectMember.objects.filter(project=project, role__gte=ROLE.MEMBER.value, is_active=True).values_list(
            "member_id", flat=True
        )
    )


def full_url(path):
    return f"{(settings.WEB_URL or settings.APP_BASE_URL or '').rstrip('/')}{path}"


def with_ids(rows, column, ids):
    """Whether any of ``rows`` has one of the ids. Without ids: whether there are none at all."""
    return Q(Exists(rows.filter(**{f"{column}__in": ids}))) if ids else ~Q(Exists(rows))


def assigned_to(issue_path):
    def match(ids, ctx):
        return with_ids(IssueAssignee.objects.filter(issue_id=OuterRef(issue_path)), "assignee_id", ids)

    return match


def has_label(ids, ctx):
    return with_ids(IssueLabel.objects.filter(issue_id=OuterRef("pk"), label__deleted_at__isnull=True), "label_id", ids)


def in_module(ids, ctx):
    rows = ModuleIssue.objects.filter(issue_id=OuterRef("pk"), module__deleted_at__isnull=True)
    return with_ids(rows, "module_id", ids)


def for_client(issue_path, project_path="project_id"):
    """The client behind the work, as in ``ProjectClients``: the one it was given to, else the project's only one."""

    def match(ids, ctx):
        given = ClientWorkItem.objects.filter(issue_id=OuterRef(issue_path), company__deleted_at__isnull=True)
        only_client = ctx.clients.only_client
        if not ids:
            return ~Q(Exists(given)) & ~Q(**{f"{project_path}__in": list(only_client)})
        wanted = {str(value) for value in ids}
        projects = [project for project, client in only_client.items() if str(client) in wanted]
        return Q(Exists(given.filter(company_id__in=ids))) | (
            ~Q(Exists(given)) & Q(**{f"{project_path}__in": projects})
        )

    return match


def linked(outer, inner, column):
    """Clients and projects that belong together."""

    def match(ids, ctx):
        rows = ClientCompanyProject.objects.filter(
            company__deleted_at__isnull=True, project__deleted_at__isnull=True, **{inner: OuterRef(outer)}
        )
        return with_ids(rows, column, ids)

    return match


def issue_client(issue, ctx):
    return work_item_client(issue, ctx.clients)


def issue_key(issue):
    return f"{issue.project.identifier}-{issue.sequence_id}"


def issue_url(issue, slug):
    return f"/{slug}/browse/{issue_key(issue)}/"


def assignees(issue):
    return User.objects.filter(
        id__in=IssueAssignee.objects.filter(issue=issue).values("assignee_id"), is_active=True
    ).order_by("first_name", "last_name")


def names(people):
    return ", ".join(person_name(person) for person in people)


def client_name(about):
    def value(record, ctx):
        client = about().client(record, ctx)
        return client.name if client else ""

    return value


def work_words(issue_of, client_of):
    """The words every message about a work item can use."""

    def of(value):
        return lambda record, ctx: value(issue_of(record))

    def due_date(record, ctx):
        return short_date(issue_of(record).target_date, ctx.language)

    def priority(record, ctx):
        return choice_name(issue_of(record).priority, ctx.language)

    return [
        Word("name", of(lambda issue: issue.name), for_client=True),
        Word("key", of(issue_key), for_client=True),
        Word("client", client_of, for_client=True),
        Word("project", of(lambda issue: issue.project.name)),
        Word("state", of(lambda issue: issue.state.name if issue.state else "")),
        Word("priority", priority),
        Word("due_date", due_date, for_client=True),
        Word("people", of(lambda issue: names(assignees(issue)))),
        Word("lead", of(lambda issue: person_name(issue.project.project_lead))),
    ]


def team_clients(slug):
    return ClientCompany.objects.filter(workspace__slug=slug)
