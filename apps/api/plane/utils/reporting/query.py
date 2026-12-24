# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Works out reports. The table, charts, files, emails and the list behind a number all come from here.

Every number is worked out for one reader. Each level of a report is asked from the database on its own,
because rows can overlap: work of two people is in both their rows, and once in the total.
"""

# Python imports
from collections import defaultdict
from datetime import date, datetime, time, timedelta
from functools import cached_property
from uuid import UUID

# Django imports
from django.db.models import (
    BooleanField,
    Case,
    CharField,
    DateField,
    Exists,
    ExpressionWrapper,
    F,
    FilteredRelation,
    FloatField,
    IntegerField,
    OuterRef,
    Q,
    Subquery,
    Sum,
    Value,
    When,
    Window,
)
from django.db.models.functions import (
    Cast,
    Coalesce,
    Concat,
    ExtractIsoWeekDay,
    Lower,
    Mod,
    NullIf,
    RowNumber,
    Trim,
    TruncDate,
    TruncMonth,
    TruncQuarter,
    TruncYear,
)
from django.utils import timezone

# Module imports
from plane.db.models import (
    Budget,
    BudgetState,
    ClientWorkItem,
    Issue,
    IssueAssignee,
    IssueLabel,
    Label,
    Project,
    ProjectUpdate,
    State,
    TimeEntry,
    User,
    WorkspaceMember,
)
from plane.utils.budget import ZERO, approved_time
from plane.utils.client_portal import person_name
from plane.utils.dashboard import ChartData
from plane.utils.modules import modules_on
from plane.utils.money import Money
from plane.utils.reporting.clients import with_client
from plane.utils.reporting.catalog import CHOICES, SOURCES, TIME_GROUPS
from plane.utils.reporting.definition import NO_ACCESS
from plane.utils.reporting.money_columns import (
    Amounts,
    HoursMoney,
    RecordMoney,
    Result,
    amount_in,
    others_than,
)
from plane.utils.reporting.periods import (
    ReportError,
    add_months,
    period_before,
    period_days,
    week_of,
)
from plane.utils.time_tracking import (
    IS_BILLED,
    ProjectClients,
    entries_with_client,
    is_workspace_admin,
    team_project_ids,
)

# More lowest rows than this don't fit on a page
MAX_ROWS = 50_000
MAX_CHART_ROWS = 200
# Every day of a year, and then some. More dates than this don't fit in a chart
MAX_CHART_DATES = 400
CHUNK = 2000

# The module behind a source. Work and projects are always there
MODULES = {"hours": "time", "clients": "clients"}

IS_CLOSED = Q(state__group__in=["completed", "cancelled"])


class Reader:
    """Who a report is worked out for: what they may see, their own day, and the first day of their week."""

    def __init__(self, user, workspace, today, week_start, is_outside=False):
        """``is_outside``: someone outside the team gets it, with the access of ``user``."""
        self.user = user
        self.workspace = workspace
        self.today = today
        self.week_start = week_start
        self.is_outside = is_outside
        self.is_admin = is_workspace_admin(user, workspace.slug)
        self.modules = modules_on(workspace.slug)
        # Work counts where they're on the team, for admins too. None: everyone's hours, as on the Time page
        self.work_projects = team_project_ids(user, workspace.slug)
        self.hours_projects = None if self.is_admin else self.work_projects

    def has(self, source):
        """Whether the part of the app these records come from is turned on."""
        return MODULES.get(source.key, "projects") in self.modules

    def sees(self, source, column):
        """Whether this person may know a column. A number made of others needs all of them."""
        if not self.has(source):
            return False
        if column.who == "cost" and self.is_outside:
            return False
        if column.who in ("money", "cost"):
            return self.money.sees_all and all(module in self.modules for module in column.needs)
        share_of, borrowed = getattr(column, "share_of", None), getattr(column, "borrowed", None)
        if share_of and not all(self.sees(source, source.number(key)) for key in share_of):
            return False
        lender = SOURCES[borrowed.source] if borrowed else None
        return lender is None or self.sees(lender, lender.number(borrowed.number))

    @cached_property
    def clients(self):
        return ProjectClients(self.workspace.slug)

    @cached_property
    def money(self) -> Money:
        return Money(self.user, self.workspace.slug)

    def money_budgets(self):
        """The budgets whose amounts this person sees. Fewer than they can open: those also show hours only."""
        budgets = Budget.objects.filter(workspace=self.workspace).exclude(state=BudgetState.PROPOSED)
        if self.money.sees_all:
            return budgets
        return budgets.filter(owner=self.user) if self.money.sees_some else budgets.none()

    def entries(self, first, last):
        """The time this person can read, with the client it's for, as on the Time page."""
        entries = entries_with_client(self.workspace.slug).filter(date__gte=first, date__lte=last)
        return entries if self.hours_projects is None else entries.filter(project_id__in=self.hours_projects)

    def scope(self, projects=None) -> dict:
        """How many of the workspace's projects they see. Without ``projects``: those whose hours they read."""
        ids = set(Project.objects.filter(workspace=self.workspace).values_list("id", flat=True))
        seen = self.hours_projects if projects is None else projects
        return {"seen": len(ids if seen is None else ids & seen), "all": len(ids)}

    @cached_property
    def waiting_ids(self):
        data = ChartData(self.user, self.workspace.slug, self.today, self.week_start)
        return data.waiting_ids(self.work_projects)

    @cached_property
    def projects(self):
        """The projects this person can read hours of, by id."""
        projects = Project.objects.filter(workspace=self.workspace).select_related("project_lead")
        if self.hours_projects is not None:
            projects = projects.filter(id__in=self.hours_projects)
        return {project.id: project for project in projects}

    @cached_property
    def client_ids(self):
        """Admins see every client. Others see the ones they work for."""
        if self.hours_projects is None:
            return set(self.clients.companies)
        linked = {
            company_id for company_id, projects in self.clients.projects_of.items() if projects & self.hours_projects
        }
        given = ClientWorkItem.objects.filter(
            project_id__in=self.hours_projects, company__in=self.clients.companies
        ).order_by()
        return linked | set(given.values_list("company_id", flat=True).distinct())

    @cached_property
    def _names(self):
        members = WorkspaceMember.objects.filter(workspace=self.workspace, member__is_bot=False)
        people = User.objects.filter(id__in=members.values("member_id"))
        return {
            "client": {id: self.clients.companies[id].name for id in self.client_ids},
            "project": {project.id: project.name for project in self.projects.values()},
            "person": {user.id: person_name(user) for user in people},
        }

    def names(self, kind):
        return self._names[kind]

    def values(self):
        """What the filters offer. Labels and states of different projects with one name are one thing."""
        by_name = lambda names: sorted(names, key=str.casefold)  # noqa: E731
        labels = Label.objects.filter(
            Q(project__isnull=True) | Q(project_id__in=self.projects), workspace=self.workspace
        )
        states = State.objects.filter(project_id__in=self.projects)
        return {
            **{
                kind: [
                    {"id": str(id), "name": name}
                    for id, name in sorted(self.names(kind).items(), key=lambda row: row[1].casefold())
                ]
                for kind in ("client", "project", "person")
            },
            "label": by_name(labels.order_by().values_list("name", flat=True).distinct()),
            "state": by_name(states.order_by().values_list("name", flat=True).distinct()),
        }


def _yes(condition):
    return Case(When(condition, then=Value(True)), default=Value(False), output_field=BooleanField())


def _one(condition):
    return Case(When(condition, then=Value(1)), default=Value(0), output_field=IntegerField())


def _person_sort(path):
    name = Trim(Concat(F(f"{path}__first_name"), Value(" "), F(f"{path}__last_name")))
    return Lower(Coalesce(NullIf(name, Value("")), F(f"{path}__display_name")))


def _rank(expression, choices):
    return Case(
        *(When(Q(**{expression: choice}), then=Value(place)) for place, choice in enumerate(choices)),
        default=None,
        output_field=IntegerField(),
    )


def _as_date(value):
    return value.date() if isinstance(value, datetime) else value


class DatabaseRows:
    """Time entries or work items: one database row for each."""

    kind = ""
    # The numbers a row has itself. Shares are worked out from these
    numbers = {}
    # What ``money`` works out, outside the database
    amounts = ()

    def __init__(self, reader, day, period, filters=()):
        self.reader = reader
        self.day = day
        self.period = period
        self.source = SOURCES[self.kind]
        self.rows = self.base()
        if period:
            self.rows = self.in_period(self.rows)
        for number, row in enumerate(filters):
            self.rows = self.filtered(self.rows, row, f"filter_{number}")

    # Level by level

    def level(self, groups, keys, limit=None):
        """The numbers for each value of the groups. Without groups there's one row, the total."""
        rows, names = self.rows, []
        for place, group in enumerate(groups):
            rows = self.grouped(rows, group, f"group_{place}")
            names.append(f"group_{place}")
        rows = rows.annotate(**{f"value_{key}": self.numbers[key](self) for key in keys})
        totals = {f"total_{key}": Coalesce(Sum(f"value_{key}"), 0) for key in keys}
        if not groups:
            found = rows.order_by().aggregate(**totals)
            return {(): {key: found[f"total_{key}"] for key in keys}}
        found = rows.order_by().values(*names).annotate(**totals)
        if limit:
            found = found[:limit]
        return {tuple(row[name] for name in names): {key: row[f"total_{key}"] for key in keys} for row in found}

    def count(self, groups):
        rows, names = self.rows, []
        for place, group in enumerate(groups):
            rows = self.grouped(rows, group, f"group_{place}")
            names.append(f"group_{place}")
        return rows.order_by().values(*names).distinct().count() if groups else rows.count()

    def grouped(self, rows, group, name):
        if group == "label":
            path = self.label_path
            rows = rows.annotate(
                label_link=FilteredRelation(
                    path,
                    condition=Q(**{f"{path}__deleted_at__isnull": True}) & ~Q(**{f"{path}__in": self.other_labels}),
                )
            )
            return rows.annotate(**{name: F("label_link__label__name")})
        return rows.annotate(**{name: self.expression(group)})

    @cached_property
    def other_labels(self):
        """Links to labels that shouldn't count: deleted ones, and a second one with the same name."""
        links = IssueLabel.objects.filter(workspace=self.reader.workspace).annotate(
            place=Window(RowNumber(), partition_by=[F("issue_id"), F("label__name")], order_by=[F("id")])
        )
        doubles = links.filter(place__gt=1).order_by().values_list("id", flat=True)
        gone = Q(label__deleted_at__isnull=False) | Q(issue__deleted_at__isnull=False)
        left = IssueLabel.objects.filter(gone, workspace=self.reader.workspace).order_by()
        return [*doubles, *left.values_list("id", flat=True)]

    def with_keys(self, groups, keys):
        """The same rows, limited to one cell of the report."""
        for place, (group, key) in enumerate(zip(groups, keys)):
            name = f"group_{place}"
            rows = self.grouped(self.rows, group, name)
            self.rows = rows.filter(**({f"{name}__isnull": True} if key is None else {name: key}))
        return self

    # Time

    def time_expression(self, group):
        day = self.day_expression
        if group == "day":
            return ExpressionWrapper(day, output_field=DateField())
        if group == "week":
            # Whole days since the reader's week began
            back = Mod(ExtractIsoWeekDay(day) - Value(self.reader.week_start) + Value(7), Value(7))
            return ExpressionWrapper(day - Cast(back, IntegerField()), output_field=DateField())
        trunc = {"month": TruncMonth, "quarter": TruncQuarter, "year": TruncYear}[group]
        return trunc(day, output_field=DateField())

    # Filters

    def filtered(self, rows, row, name):
        field, op, value = row["field"], row["op"], row["value"]
        kind = self.source.filter(field).kind
        if field in self.many:
            return rows.filter(self.has_any(field, value) if op == "is" else ~self.has_any(field, value))
        rows = rows.annotate(**{name: self.filter_expression(field)})
        if kind == "bool":
            return rows.filter(**{name: value})
        if op in ("empty", "not_empty"):
            return rows.filter(**{f"{name}__isnull": op == "empty"})
        if op in ("more", "less"):
            return rows.filter(**{f"{name}__{'gt' if op == 'more' else 'lt'}": value})
        if op == "contains":
            return rows.filter(**{f"{name}__icontains": value})
        blank = Q(**{f"{name}__isnull": True})
        picked = Q(**{f"{name}__in": [item for item in value if item is not None]})
        if op == "is":
            return rows.filter(picked | blank if None in value else picked)
        return rows.filter(~picked & ~blank if None in value else ~picked | blank)

    def filter_expression(self, field):
        return self.label_expression if field == "work_item" else self.expression(field)

    def has_any(self, field, values):
        """Whether a work item has one of these labels or people. None: it has none at all."""
        links, value_path = self.links(field)
        links = links.filter(issue_id=OuterRef(self.issue_path))
        found = Exists(links.filter(**{f"{value_path}__in": [value for value in values if value is not None]}))
        return found | ~Exists(links) if None in values else Q(found)

    def links(self, field):
        if field == "label":
            return IssueLabel.objects.filter(label__deleted_at__isnull=True), "label__name"
        return IssueAssignee.objects.all(), "assignee_id"

    # One row for each record

    def plain(self, columns, sort):
        """The facts and numbers of each record, in order. Yields one dict per record."""
        asked = [key for key in columns if key not in self.many and key not in self.amounts]
        rows = self.rows.annotate(
            **{f"column_{key}": self.plain_expression(key) for key in asked if key not in self.shares},
            **{f"value_{key}": self.numbers[key](self) for key in self.numbers if key not in asked},
            open_key=self.open_expression,
        )
        return self.ordered(rows, sort)

    @property
    def shares(self):
        return {number.key: number.share_of for number in self.source.numbers if number.share_of}

    def plain_expression(self, key):
        if key in self.numbers:
            return self.numbers[key](self)
        return self.label_expression if key == "work_item" else self.expression(key)

    def ordered(self, rows, sort):
        if not sort:
            return rows.order_by(*self.default_order)
        expression = self.sort_expression(sort["column"])
        way = "desc" if sort["descending"] else "asc"
        return rows.annotate(sort_key=expression).order_by(
            getattr(F("sort_key"), way)(nulls_last=True), *self.default_order
        )

    def sort_expression(self, key):
        if key in self.numbers:
            return self.numbers[key](self)
        if key in self.shares:
            part, whole = (self.numbers[name](self) for name in self.shares[key])
            return Cast(part, FloatField()) / NullIf(Cast(whole, FloatField()), Value(0.0))
        kind = self.source.fact(key).kind
        if kind == "client":
            companies = self.reader.clients.companies
            return Lower(
                Case(
                    *(When(client_key=id, then=Value(company.name)) for id, company in companies.items()),
                    default=None,
                    output_field=CharField(),
                )
            )
        if kind == "project":
            return Lower("project__name")
        if kind == "person":
            return _person_sort(self.person_paths[key])
        if kind in CHOICES:
            return _rank(self.choice_paths[key], CHOICES[kind])
        expression = self.plain_expression(key)
        return Lower(expression) if kind in ("text", "work_item", "state") else expression

    def rows_data(self, rows, columns, visible):
        """Turns a page of ``plain`` rows into what people read."""
        rows = list(rows)
        many = {key: self.many_values(key, [row.pk for row in rows]) for key in columns if key in self.many}
        names = {}
        for key in columns:
            fact = self.source.fact(key)
            if fact and key not in self.many and fact.kind in ("client", "project", "person"):
                names[key] = self.names(fact.kind, {getattr(row, f"column_{key}") for row in rows})
        data = []
        for row in rows:
            values = {}
            for key in columns:
                if key not in visible:
                    continue
                if key in many:
                    values[key] = many[key].get(row.pk, [])
                elif key in self.amounts:
                    values[key] = self.money.of(row.pk).data(self.reader.workspace.currency)
                elif key in self.shares:
                    part, whole = (self.row_number(row, name) for name in self.shares[key])
                    values[key] = share(part, whole)
                else:
                    value = getattr(row, f"column_{key}")
                    values[key] = names[key].get(value) if key in names else _plain(value)
            data.append(
                {
                    "level": 0,
                    "keys": [str(row.pk)],
                    "names": [None],
                    "values": values,
                    "id": str(row.pk),
                    "url": self.url(row),
                }
            )
        return data

    def row_number(self, row, key):
        asked = getattr(row, f"column_{key}", None)
        return getattr(row, f"value_{key}") if asked is None else asked

    def url(self, row):
        """Where to open the work item, for people who can."""
        if not row.open_key or row.project_id not in self.reader.work_projects:
            return None
        return f"/{self.reader.workspace.slug}/browse/{row.open_key}/"

    def names(self, kind, ids):
        ids = {id for id in ids if id}
        if kind == "client":
            return {id: company.name for id, company in self.reader.clients.companies.items() if id in ids}
        if kind == "project":
            return {id: project.name for id, project in self.reader.projects.items() if id in ids}
        return {user.id: person_name(user) for user in User.objects.filter(id__in=ids)}

    def key_names(self, group, keys):
        """The name of each value of a group. Without one, the app has its own word for it."""
        kind = self.source.fact(group).kind
        if kind in ("client", "project", "person"):
            return self.names(kind, keys)
        if kind in ("label", "state"):
            return {key: key for key in keys}
        if kind == "work_item":
            return self.work_item_names(keys)
        return {}

    def records(self, column, limit, offset):
        """What's behind a number: the records that add up to it, each with its part."""
        part = self.shares[column][0] if column in self.shares else column
        whole = self.shares[column][1] if column in self.shares else column
        rows = self.rows.annotate(part=self.numbers[part](self), whole=self.numbers[whole](self)).filter(whole__gt=0)
        total = rows.count()
        page = list(self.record_page(rows)[offset : offset + limit])
        return total, self.record_data(page)

    def record_page(self, rows):
        rows = rows.annotate(open_key=self.open_expression, name_key=self.label_expression)
        return rows.order_by(*self.default_order)


class HoursRows(DatabaseRows):
    kind = "hours"
    label_path = "issue__label_issue"
    issue_path = "issue_id"
    many = ("label",)
    default_order = ("-date", "-created_at", "id")
    person_paths = {"person": "user", "project_lead": "project__project_lead"}
    choice_paths = {"state_group": "issue__state__group", "priority": "issue__priority"}
    # The hours of deleted work items stay. The rest of the work item is gone
    is_there = Q(issue__isnull=False, issue__deleted_at__isnull=True)

    numbers = {
        "minutes": lambda self: F("minutes"),
        "billable_minutes": lambda self: Case(
            When(self.is_billable, then=F("billable_minutes")), default=Value(0), output_field=IntegerField()
        ),
        "entries": lambda self: Value(1, output_field=IntegerField()),
    }
    amounts = ("worth",)
    # Without a client there is nobody to bill
    is_billable = Q(is_billable=True, client_key__isnull=False) & IS_BILLED

    def base(self):
        entries = TimeEntry.objects.filter(workspace=self.reader.workspace, project__deleted_at__isnull=True)
        if self.reader.hours_projects is not None:
            entries = entries.filter(project_id__in=self.reader.hours_projects)
        if self.reader.is_outside:
            # Hours that wait for a yes can still change
            entries = entries.filter(approved_time())
        return with_client(entries, self.reader.clients, "issue__client_items")

    @cached_property
    def money(self) -> HoursMoney:
        return HoursMoney(self)

    def level(self, groups, keys, limit=None):
        plain = [key for key in keys if key not in self.amounts]
        # The groups are there without a number too
        found = super().level(groups, plain or ["entries"], limit)
        if len(plain) < len(keys):
            worths = self.money.level(groups)
            for group, values in found.items():
                values["worth"] = worths.get(group) or Amounts()
        return found

    def by_worth(self, descending):
        """The ids of all entries by what they're worth, and those without a worth last."""
        ids = self.rows.order_by(*self.default_order).values_list("id", flat=True)
        own = self.reader.workspace.currency
        worth = {id: amount if currency == own else ZERO for id, (currency, amount) in self.money.by_entry.items()}
        return _sorted(ids, worth.get, descending)

    def in_period(self, rows):
        return rows.filter(date__gte=self.period.start, date__lte=self.period.end)

    @property
    def day_expression(self):
        return F("date")

    @property
    def label_expression(self):
        live = Concat(
            F("issue__project__identifier"),
            Value("-"),
            Cast("issue__sequence_id", CharField()),
            Value(" "),
            F("issue__name"),
            output_field=CharField(),
        )
        # Time without a work item only has its note to go by
        other = Coalesce(NullIf(F("work_item"), Value("")), F("note"), output_field=CharField())
        return Case(When(self.is_there, then=live), default=other, output_field=CharField())

    @property
    def open_expression(self):
        key = Concat(
            F("issue__project__identifier"),
            Value("-"),
            Cast("issue__sequence_id", CharField()),
            output_field=CharField(),
        )
        return Case(When(self.is_there, then=key), default=None, output_field=CharField())

    def expression(self, key):
        if key in TIME_GROUPS:
            return self.time_expression(key)
        if key == "is_billable":
            return _yes(self.is_billable)
        if key == "work_item":
            # A deleted work item has only its name left to group by
            return Case(
                When(self.is_there, then=Cast("issue_id", CharField())),
                default=NullIf(F("work_item"), Value("")),
                output_field=CharField(),
            )
        of_the_work = {
            "state": "issue__state__name",
            "state_group": "issue__state__group",
            "priority": "issue__priority",
        }
        if key in of_the_work:
            return Case(When(self.is_there, then=F(of_the_work[key])), default=None, output_field=CharField())
        paths = {"client": "client_key", "project": "project_id", "person": "user_id"}
        return F({**paths, "project_lead": "project__project_lead_id"}.get(key, key))

    def sort_expression(self, key):
        if key in self.choice_paths:
            return Case(
                When(self.is_there, then=super().sort_expression(key)), default=None, output_field=IntegerField()
            )
        return super().sort_expression(key)

    def many_values(self, key, ids):
        links = IssueLabel.objects.filter(
            label__deleted_at__isnull=True, issue__deleted_at__isnull=True, issue__time_entries__in=ids
        )
        names = defaultdict(set)
        for entry_id, name in links.order_by().values_list("issue__time_entries__id", "label__name"):
            names[entry_id].add(name)
        return {id: sorted(found, key=str.casefold) for id, found in names.items()}

    def work_item_names(self, keys):
        ids = [id for id in map(_uuid, keys) if id]
        names = {key: key for key in keys if key}
        for start in range(0, len(ids), CHUNK):
            issues = Issue.objects.filter(id__in=ids[start : start + CHUNK])
            for id, identifier, number, name in issues.values_list("id", "project__identifier", "sequence_id", "name"):
                names[str(id)] = f"{identifier}-{number} {name}"
        return names

    def record_data(self, page):
        clients = self.names("client", {row.client_key for row in page})
        people = self.names("person", {row.user_id for row in page})
        return [
            {
                "id": str(row.id),
                "date": row.date.isoformat(),
                "work_item": row.name_key,
                "client": clients.get(row.client_key),
                "project": self.reader.projects[row.project_id].name,
                "person": people.get(row.user_id),
                "url": self.url(row),
                "value": row.part,
            }
            for row in page
        ]


class WorkItemRows(DatabaseRows):
    kind = "work_items"
    label_path = "label_issue"
    issue_path = "pk"
    many = ("person", "label")
    person_paths = {"made_by": "created_by"}
    choice_paths = {"state_group": "state__group", "priority": "priority"}
    date_fields = {
        "created_at": "created_at",
        "completed_at": "completed_at",
        "start_date": "start_date",
        "due_date": "target_date",
    }

    # The same words as on the dashboards. See ChartData.work
    numbers = {
        "work_items": lambda self: Value(1, output_field=IntegerField()),
        "open_count": lambda self: Case(When(IS_CLOSED, then=Value(0)), default=Value(1), output_field=IntegerField()),
        "done_count": lambda self: _one(Q(state__group="completed")),
        "late_count": lambda self: Case(
            When(IS_CLOSED, then=Value(0)),
            When(target_date__lt=self.reader.today, then=Value(1)),
            default=Value(0),
            output_field=IntegerField(),
        ),
        "waiting_count": lambda self: _one(Q(id__in=self.reader.waiting_ids)),
    }

    @property
    def default_order(self):
        if not self.day:
            return ("project__identifier", "sequence_id", "id")
        return (F(self.date_fields[self.day]).desc(nulls_last=True), "project__identifier", "sequence_id", "id")

    def base(self):
        issues = Issue.issue_objects.filter(workspace=self.reader.workspace, project__deleted_at__isnull=True)
        issues = issues.filter(project_id__in=self.reader.work_projects)
        # Texts and files of work items can be long, and no report shows them
        issues = issues.only("id", "project_id", "sequence_id")
        return with_client(issues, self.reader.clients, "client_items")

    def in_period(self, rows):
        field = self.date_fields[self.day]
        if self.day in ("start_date", "due_date"):
            return rows.filter(**{f"{field}__gte": self.period.start, f"{field}__lte": self.period.end})
        # The day follows the reader's timezone, which is turned on
        start, end = (
            timezone.make_aware(datetime.combine(day, time.min))
            for day in (self.period.start, self.period.end + timedelta(days=1))
        )
        return rows.filter(**{f"{field}__gte": start, f"{field}__lt": end})

    def date_expression(self, key):
        field = self.date_fields[key]
        return TruncDate(field) if key in ("created_at", "completed_at") else F(field)

    @property
    def day_expression(self):
        return self.date_expression(self.day)

    @property
    def label_expression(self):
        return Concat(
            F("project__identifier"),
            Value("-"),
            Cast("sequence_id", CharField()),
            Value(" "),
            F("name"),
            output_field=CharField(),
        )

    @property
    def open_expression(self):
        return Concat(F("project__identifier"), Value("-"), Cast("sequence_id", CharField()), output_field=CharField())

    def grouped(self, rows, group, name):
        if group == "person":
            rows = rows.annotate(
                person_link=FilteredRelation("issue_assignee", condition=Q(issue_assignee__deleted_at__isnull=True))
            )
            return rows.annotate(**{name: F("person_link__assignee_id")})
        return super().grouped(rows, group, name)

    def expression(self, key):
        if key in TIME_GROUPS:
            return self.time_expression(key)
        if key in self.date_fields:
            return self.date_expression(key)
        if key == "is_late":
            return Case(
                When(IS_CLOSED, then=Value(False)),
                When(target_date__lt=self.reader.today, then=Value(True)),
                default=Value(False),
                output_field=BooleanField(),
            )
        if key == "is_shared":
            return _yes(Q(client_link__company_id__in=list(self.reader.clients.companies), client_link__is_shared=True))
        return F(
            {
                "client": "client_key",
                "project": "project_id",
                "made_by": "created_by_id",
                "state": "state__name",
                "state_group": "state__group",
            }.get(key, key)
        )

    def many_values(self, key, ids):
        if key == "label":
            links = IssueLabel.objects.filter(issue_id__in=ids, label__deleted_at__isnull=True)
            found = defaultdict(set)
            for issue_id, name in links.order_by().values_list("issue_id", "label__name"):
                found[issue_id].add(name)
        else:
            found = defaultdict(list)
            links = IssueAssignee.objects.filter(issue_id__in=ids).order_by().values_list("issue_id", "assignee_id")
            links = list(links)
            names = self.names("person", {person_id for _, person_id in links})
            for issue_id, person_id in links:
                found[issue_id].append(names[person_id])
        return {id: sorted(names, key=str.casefold) for id, names in found.items()}

    def record_data(self, page):
        clients = self.names("client", {row.client_key for row in page})
        people = self.many_values("person", [row.id for row in page])
        return [
            {
                "id": str(row.id),
                "date": row.day_key.isoformat() if row.day_key else None,
                "work_item": row.name_key,
                "client": clients.get(row.client_key),
                "project": self.reader.projects[row.project_id].name,
                "person": ", ".join(people.get(row.id, [])) or None,
                "url": self.url(row),
                "value": row.part,
            }
            for row in page
        ]

    def record_page(self, rows):
        # Now has no date of its own. When work is due says most about it
        return super().record_page(rows).annotate(day_key=self.date_expression(self.day or "due_date"))


DATABASE_ROWS = {"hours": HoursRows, "work_items": WorkItemRows}


class RecordRows:
    """Projects or clients: a short list, with numbers counted from hours and work items."""

    kind = ""

    def __init__(self, reader, day, period, filters=(), page_filters=()):
        self.reader = reader
        self.day = day
        self.period = period
        self.source = SOURCES[self.kind]
        # A dashboard's filters limit the numbers too, so all its charts count the same
        self.page_filters = page_filters
        self.items = [item for item in self.load() if all(self.matches(item, row) for row in filters)]
        if page_filters:
            counted = self.counted_ids()
            self.items = [
                item
                for item in self.items
                if item["id"] in counted or all(self.matches(item, row) for row in page_filters)
            ]

    @cached_property
    def money(self) -> RecordMoney:
        return RecordMoney(self)

    def matches(self, item, row):
        op, value = row["op"], row["value"]
        found = item["keys"][row["field"]]
        if op in ("is", "is_not") and self.source.filter(row["field"]).kind != "bool":
            found = found if isinstance(found, list) else [found]
            hit = any((str(key) if key else None) in value for key in found or [None])
            return hit == (op == "is")
        if op == "is":
            return found == value
        if op in ("empty", "not_empty"):
            return (found is None) == (op == "empty")
        return found is not None and (found > value if op == "more" else found < value)

    def lender(self, borrowed):
        """The rows of another source that count for these records."""
        source = SOURCES[borrowed.source]
        # Hours always have a date. Work about now has none
        rows = DATABASE_ROWS[source.key](
            self.reader, borrowed.date or "", self.period if borrowed.date else None, self.page_filters
        )
        rows.rows = rows.grouped(rows.rows, borrowed.by, "lent_to").filter(
            lent_to__in=[item["id"] for item in self.items]
        )
        return rows

    def counted_ids(self):
        """The records with something to count, such as a client with work in a project that isn't theirs."""
        places = {}
        for number in self.source.numbers:
            if number.borrowed:
                places[(number.borrowed.source, number.borrowed.date)] = number.borrowed
        ids = set()
        for borrowed in places.values():
            ids |= set(self.lender(borrowed).rows.order_by().values_list("lent_to", flat=True).distinct())
        return ids

    def load_numbers(self, keys):
        """Asks each source once for all the numbers it lends."""
        asked, own = defaultdict(list), []
        for key in keys:
            number = self.source.number(key)
            if number.borrowed:
                asked[(number.borrowed.source, number.borrowed.by, number.borrowed.date)].append(number)
            elif number.who == "cost":
                for item in self.items:
                    item["numbers"][key] = self.money.results.get(item["id"]) or Result()
            elif number.kind == "money":
                found = self.money.amounts(key)
                for item in self.items:
                    item["numbers"][key] = found.get(item["id"]) or Amounts()
            else:
                own.append(key)
        for item in self.items:
            item["numbers"].update(dict.fromkeys(own, 1))
        for numbers in asked.values():
            borrowed = numbers[0].borrowed
            found = self.lender(borrowed).level([borrowed.by], [number.borrowed.number for number in numbers])
            for item in self.items:
                values = found.get((item["id"],), {})
                for number in numbers:
                    # Nobody can say how much work there is in a project they aren't on
                    is_known = borrowed.source == "hours" or item["shows_work"]
                    item["numbers"][number.key] = values.get(number.borrowed.number, 0) if is_known else None

    def level(self, groups, keys, limit=None):
        self.load_numbers(keys)
        found = defaultdict(list)
        if not groups:
            found[()] = []
        for item in self.items:
            found[tuple(item["keys"][group] for group in groups)].append(item["numbers"])
        return {group: {key: _add(row[key] for row in rows) for key in keys} for group, rows in found.items()}

    def count(self, groups):
        return (
            len({tuple(item["keys"][group] for group in groups) for item in self.items}) if groups else len(self.items)
        )

    def with_keys(self, groups, keys):
        if groups:
            wanted = list(zip(groups, keys))
            self.items = [item for item in self.items if all(item["keys"][group] == key for group, key in wanted)]
        return self

    def key_names(self, group, keys):
        if self.source.fact(group).kind == "person":
            return {user.id: person_name(user) for user in User.objects.filter(id__in=[key for key in keys if key])}
        return {}

    def plain_rows(self, columns, visible, sort, keys):
        """A row for each record, in order."""
        self.load_numbers(keys)
        shares = {number.key: number.share_of for number in self.source.numbers if number.share_of}
        own, rows = self.reader.workspace.currency, []
        for item in self.items:
            values = {}
            for key in columns:
                if key not in visible:
                    continue
                if key in shares:
                    values[key] = share(*(item["numbers"][name] for name in shares[key]))
                else:
                    value = item["numbers"][key] if self.source.number(key) else item["values"][key]
                    if isinstance(value, Result):
                        value = value.value(key, own)
                    values[key] = value.data(own) if isinstance(value, Amounts) else value
            rows.append((item, values))
        if sort:
            kind = self.source.column(sort["column"]).kind
            choices = CHOICES.get(kind)

            def place(row):
                value = row[1][sort["column"]]
                if kind == "money":
                    return amount_in(own, value)
                return choices.index(value) if choices and value else value

            rows = _sorted(rows, place, sort["descending"])
        return [
            {
                "level": 0,
                "keys": [str(item["id"])],
                "names": [item["name"]],
                "values": values,
                "id": str(item["id"]),
                "url": item["url"],
            }
            for item, values in rows
        ]

    def records(self, column, limit, offset):
        number = self.source.number(column)
        if number.share_of:
            # Both parts come from the same place, so its list has both
            borrowed = self.source.number(number.share_of[0]).borrowed
            return self.lender(borrowed).records(column, limit, offset)
        if number.borrowed:
            return self.lender(number.borrowed).records(number.borrowed.number, limit, offset)
        page = self.items[offset : offset + limit]
        return len(self.items), [
            {
                "id": str(item["id"]),
                "date": None,
                "work_item": None,
                "client": ", ".join(item["values"]["client"]) or None,
                "project": item["name"],
                "person": item["values"]["project_lead"],
                "url": item["url"],
                "value": 1,
            }
            for item in page
        ]

    def record_kind(self, column):
        number = self.source.number(column)
        while number.share_of:
            number = self.source.number(number.share_of[0])
        return number.borrowed.source if number.borrowed else self.kind


def _by_name(items):
    return sorted(items, key=lambda item: (item["name"].casefold(), str(item["id"])))


def _day(value):
    return value.isoformat() if value else None


class ProjectRows(RecordRows):
    kind = "projects"

    def load(self):
        projects = self.reader.projects
        newest = ProjectUpdate.objects.filter(project_id=OuterRef("pk")).order_by("-created_at").values("health")[:1]
        health = dict(
            Project.objects.filter(id__in=projects).annotate(health=Subquery(newest)).values_list("id", "health")
        )
        clients_of = defaultdict(list)
        for company_id, project_ids in self.reader.clients.projects_of.items():
            for project_id in project_ids:
                clients_of[project_id].append(company_id)
        companies = self.reader.clients.companies
        slug = self.reader.workspace.slug
        items = []
        for project in projects.values():
            # Work in archived projects is put away, on the dashboards too
            shows_work = project.id in self.reader.work_projects and project.archived_at is None
            facts = {
                "health": health[project.id],
                "start_date": _day(project.start_date),
                "due_date": _day(project.target_date),
                "created_at": _day(timezone.localtime(project.created_at).date()),
                "is_archived": project.archived_at is not None,
            }
            clients = clients_of[project.id]
            items.append(
                {
                    "id": project.id,
                    "name": project.name,
                    "url": f"/{slug}/projects/{project.id}/overview/" if shows_work else None,
                    "shows_work": shows_work,
                    "keys": {
                        **facts,
                        "project": project.id,
                        "client": clients,
                        "project_lead": project.project_lead_id,
                    },
                    "values": {
                        **facts,
                        "project": project.name,
                        "client": sorted((companies[id].name for id in clients), key=str.casefold),
                        "project_lead": person_name(project.project_lead) or None,
                    },
                    "numbers": {},
                }
            )
        return _by_name(items)


class ClientRows(RecordRows):
    kind = "clients"

    def load(self):
        items = []
        for company_id in self.reader.client_ids:
            company = self.reader.clients.companies[company_id]
            linked = self.reader.clients.projects_of[company_id]
            projects = [project_id for project_id in linked if project_id in self.reader.projects]
            created_at = _day(timezone.localtime(company.created_at).date())
            sees_all = self.reader.hours_projects is None or linked <= self.reader.hours_projects
            items.append(
                {
                    "id": company.id,
                    "name": company.name,
                    "url": f"/{self.reader.workspace.slug}/clients/{company.id}/",
                    "shows_work": True,
                    "keys": {"client": company.id, "project": projects, "created_at": created_at},
                    "values": {
                        "client": company.name,
                        "project": sorted((self.reader.projects[id].name for id in projects), key=str.casefold),
                        "created_at": created_at,
                        # Someone who sees only part of a client's work would read this wrong
                        "monthly_hours": company.monthly_hours if sees_all else None,
                    },
                    "numbers": {},
                }
            )
        return _by_name(items)


ROWS = {**DATABASE_ROWS, "projects": ProjectRows, "clients": ClientRows}


def share(part, whole):
    return round(part / whole, 4) if whole and part is not None else None


def _add(values):
    """The sum of what's known. Unknown when nothing is."""
    values = list(values)
    known = [value for value in values if value is not None]
    return sum(known) if known or not values else None


def _plain(value):
    if isinstance(value, (date, datetime)):
        return _as_date(value).isoformat()
    return str(value) if isinstance(value, UUID) else value


def _uuid(value):
    try:
        return UUID(value)
    except (AttributeError, TypeError, ValueError):
        return None


def _sorted(rows, get, descending):
    """Sorted by a value, with blanks last both ways. Rows that are the same keep their order."""
    filled = [row for row in rows if get(row) is not None]
    text = lambda value: value.casefold() if isinstance(value, str) else value  # noqa: E731
    filled.sort(key=lambda row: text(get(row)), reverse=descending)
    return filled + [row for row in rows if get(row) is None]


class ReportRun:
    """One report for one reader and one period."""

    def __init__(self, definition, reader, period=None):
        self.definition = definition
        self.reader = reader
        self.source = SOURCES[definition["source"]]
        self.groups = definition["groups"]
        self.columns = definition["columns"]
        self.check_access()
        self.period = period or (
            period_days(definition["period"], reader.today, reader.week_start) if definition["date"] else None
        )
        page_filters = definition.get("page_filters")
        self.rows = ROWS[self.source.key](
            reader,
            definition["date"],
            self.period,
            definition["filters"],
            **({"page_filters": page_filters} if page_filters else {}),
        )

    def check_access(self):
        """A filter or group on something hidden would give it away, one question at a time."""
        filters = [*self.definition["filters"], *self.definition.get("page_filters", [])]
        fields = [self.source.filter(row["field"]) for row in filters]
        fields += [self.source.fact(key) for key in self.groups]
        if not all(field and self.reader.sees(self.source, field) for field in fields):
            raise ReportError(NO_ACCESS, "filters", status=403)

    @cached_property
    def visible(self):
        return [key for key in self.columns if self.reader.sees(self.source, self.source.column(key))]

    @cached_property
    def numbers(self):
        """The visible numbers of this report."""
        return [number for number in map(self.source.number, self.visible) if number]

    @cached_property
    def parts(self):
        """The numbers to ask for. A share needs its two parts."""
        parts = []
        for number in self.numbers:
            parts += [key for key in number.share_of or (number.key,) if key not in parts]
        return parts

    @property
    def sort(self):
        sort = self.definition["sort"]
        return sort if sort and sort["column"] in self.visible else {}

    def finish(self, raw):
        """What people read: shares divided after adding up, and a list of amounts."""

        def finished(number):
            if number.share_of:
                return share(*(raw[key] for key in number.share_of))
            if number.who == "cost":
                return (raw[number.key] or Result()).value(number.key, self.own_currency)
            if number.kind == "money":
                return (raw[number.key] or Amounts()).data(self.own_currency)
            return raw[number.key]

        return {number.key: finished(number) for number in self.numbers}

    @property
    def own_currency(self):
        return self.reader.workspace.currency

    def is_money(self, column):
        return self.source.column(column).kind == "money"

    def currencies(self, column):
        """Every currency in a column of amounts, the workspace's own first."""
        found = self.rows.money.currencies(column) or {self.own_currency}
        return sorted(found, key=lambda currency: (currency != self.own_currency, currency))

    def level_values(self, count, limit=None):
        """The numbers for the first ``count`` groups. Later kinds of numbers have this one place to join in."""
        raw = self.rows.level(self.groups[:count], self.parts, limit)
        return {keys: self.finish(values) for keys, values in raw.items()}

    @cached_property
    def totals(self):
        return self.level_values(0)[()] if self.numbers else {}

    def tree(self, limit):
        """All rows of a grouped report, each group followed by what's in it."""
        depth = len(self.groups)
        lowest = self.level_values(depth, limit + 1)
        if len(lowest) > limit:
            raise too_many(limit)
        levels = [self.level_values(count) for count in range(1, depth)] + [lowest]
        names = [
            self.rows.key_names(group, {keys[place] for keys in levels[-1]}) for place, group in enumerate(self.groups)
        ]
        inside = defaultdict(list)
        for level in levels:
            for keys in level:
                inside[keys[:-1]].append(keys)
        rows = []

        def add(parent):
            place = len(parent)
            for keys in self.in_order(inside[parent], levels[place], names[place], place):
                rows.append(
                    {
                        "level": place + 1,
                        "keys": [_plain(key) for key in keys],
                        "names": [names[at].get(key) for at, key in enumerate(keys)],
                        "values": levels[place][keys],
                        "id": None,
                        "url": None,
                    }
                )
                if place + 1 < depth:
                    add(keys)

        add(())
        return rows

    def in_order(self, siblings, values, names, place):
        fact = self.source.fact(self.groups[place])
        if fact.kind == "time" and (place > 0 or not self.sort):
            return sorted(siblings, key=lambda keys: keys[-1] or date.max)
        choices = CHOICES.get(fact.kind)

        def name(keys):
            if choices and keys[-1] in choices:
                return choices.index(keys[-1])
            return (names.get(keys[-1]) or str(keys[-1] or "")).casefold()

        blanks = [keys for keys in siblings if keys[-1] is None]
        siblings = sorted((keys for keys in siblings if keys[-1] is not None), key=name) + blanks
        sort = self.sort or ({"column": self.numbers[0].key, "descending": True} if self.numbers else None)
        if not sort:
            return siblings
        column = sort["column"]
        get = lambda keys: values[keys][column]  # noqa: E731
        if self.is_money(column):
            get = lambda keys: amount_in(self.own_currency, values[keys][column])  # noqa: E731
        return _sorted(siblings, get, sort["descending"])

    def plain(self, limit=None, offset=0):
        """A report without groups: one row for each record."""
        if isinstance(self.rows, RecordRows):
            rows = self.rows.plain_rows(self.columns, self.visible, self.sort, self.parts)
            return rows[offset : offset + limit if limit else None]
        if self.sorts_by_money:
            return self.picked(self.rows.by_worth(self.sort["descending"])[offset : offset + limit if limit else None])
        rows = self.rows.plain(self.visible, self.sort)
        rows = rows[offset : offset + limit] if limit else rows
        return self.rows.rows_data(rows, self.visible, self.visible)

    @property
    def sorts_by_money(self):
        return bool(self.sort) and self.is_money(self.sort["column"])

    def picked(self, ids):
        """The rows with these ids, in this order."""
        found = self.rows.plain(self.visible, {}).in_bulk(ids)
        return self.rows.rows_data([found[id] for id in ids if id in found], self.visible, self.visible)

    def plain_in_chunks(self):
        if isinstance(self.rows, RecordRows):
            yield from self.plain()
            return
        if self.sorts_by_money:
            ids = self.rows.by_worth(self.sort["descending"])
            for start in range(0, len(ids), CHUNK):
                yield from self.picked(ids[start : start + CHUNK])
            return
        chunk = []
        for row in self.rows.plain(self.visible, self.sort).iterator(chunk_size=CHUNK):
            chunk.append(row)
            if len(chunk) == CHUNK:
                yield from self.rows.rows_data(chunk, self.visible, self.visible)
                chunk = []
        yield from self.rows.rows_data(chunk, self.visible, self.visible)

    @property
    def adds_up(self):
        return not any(self.source.fact(key).has_many for key in self.groups)

    # Charts

    def chart(self, tree, keys=None):
        """What the chart draws. ``rest`` is what's left out, so everything still adds up to the total.

        Of amounts it draws the workspace's own currency. ``others`` has the totals in other ones.

        ``keys`` are the rows of the chart it's compared with.
        """
        chart = self.definition["chart"]
        column = chart.get("column")
        if chart["kind"] == "table" or column not in self.visible:
            return None
        total = self.totals[column]
        answer = {"total": self.drawn(total), "rows": [], "rest": None, "is_too_long": False}
        if self.is_money(column):
            answer["others"] = others_than(self.own_currency, total or [])
        if chart["kind"] == "number":
            return answer
        rows = self.bars(tree, column)
        # Every date stays, also one with only another currency
        if self.groups and self.source.fact(self.groups[0]).kind == "time":
            dates = self.every_date(rows, column)
            return {**answer, "is_too_long": True} if dates is None else {**answer, "rows": dates}
        if self.is_money(column):
            firsts = [row for row in tree if row["level"] <= 1]
            rows = [bar for bar, row in zip(rows, firsts) if not self.is_only_in_others(row["values"].get(column))]
        # The table can be sorted by a name. A chart starts with the highest, so what's left out is small
        if chart["kind"] == "donut" or self.sort.get("column") != column:
            rows = _sorted(rows, lambda row: row["value"], descending=True)
        if keys is not None and len(rows) > MAX_CHART_ROWS:
            return {**answer, "rows": [row for row in rows if row["key"] in keys]}
        left = rows[MAX_CHART_ROWS:]
        if left:
            adds_up = self.source.number(column).adds_up
            answer["rest"] = {"count": len(left), "value": _add(row["value"] for row in left) if adds_up else None}
        return {**answer, "rows": rows[:MAX_CHART_ROWS]}

    def drawn(self, value):
        """An amount as the plain number a chart needs. Other numbers stay as they are."""
        return float(amount_in(self.own_currency, value) or 0) if isinstance(value, list) else value

    def is_only_in_others(self, amounts) -> bool:
        """Whether it's all in other currencies. ``others`` has it then, and a bar would say it's nothing."""
        return (
            bool(amounts)
            and not amount_in(self.own_currency, amounts)
            and bool(others_than(self.own_currency, amounts))
        )

    def bar(self, row, column):
        value = self.drawn(row["values"].get(column))
        return {"key": row["keys"][-1], "name": row["names"][-1], "value": value, "parts": []}

    def bars(self, tree, column):
        """The first level of a report, with what's in it when the chart shows that."""
        if not self.groups:
            return [self.bar(row, column) for row in tree] if self.source.names_rows else []
        rows = []
        shows_parts = self.definition["chart"]["kind"] in ("line", "stacked") and len(self.groups) > 1
        for row in tree:
            if row["level"] == 1:
                rows.append(self.bar(row, column))
            elif row["level"] == 2 and shows_parts:
                rows[-1]["parts"].append({key: value for key, value in self.bar(row, column).items() if key != "parts"})
        return rows

    def every_date(self, rows, column):
        """Every day, week or month of the period from old to new, also the ones where nothing happened.

        None when there are too many to draw.
        """
        found = {row["key"]: row for row in rows}
        nothing = 0 if self.source.number(column).adds_up else None
        ahead = self.definition["date"] in ("start_date", "due_date")
        end = self.period.end if ahead else max(min(self.period.end, self.reader.today), self.period.start)
        filled = []
        for day in _buckets(self.groups[0], self.period.start, end, self.reader.week_start):
            if len(filled) == MAX_CHART_DATES:
                return None
            key = day.isoformat()
            filled.append(found.pop(key, {"key": key, "name": None, "value": nothing, "parts": []}))
        # What lies past today, such as hours someone logged from a timezone ahead
        return filled + sorted(found.values(), key=lambda row: row["key"])


def _buckets(group, start, end, week_start):
    if group in ("day", "week"):
        day = week_of(start, week_start) if group == "week" else start
        step = timedelta(days=7 if group == "week" else 1)
        while day <= end:
            yield day
            day += step
        return
    months = {"month": 1, "quarter": 3, "year": 12}[group]
    day = date(start.year, (start.month - 1) // months * months + 1, 1)
    while day <= end:
        yield day
        day = add_months(day, months)


def too_many(limit):
    return ReportError(f"That makes more than {limit:,} rows. Pick a shorter period or fewer groupings.", "groups")


def run_report(definition, reader, *, limit=50, offset=0, compare=""):
    """What the page shows. Counting starts at zero, over subtotals and all."""
    run = ReportRun(definition, reader)
    if run.groups:
        tree = run.tree(MAX_ROWS)
        rows, total = tree[offset : offset + limit], len(tree)
    else:
        total = run.rows.count([])
        named = run.source.names_rows
        tree = run.plain() if named else []
        rows = tree[offset : offset + limit] if named else run.plain(limit, offset)
    chart = run.chart(tree)
    return {
        "period": _period_data(run.period),
        "groups": run.groups,
        "columns": [
            {"key": key, "kind": run.source.column(key).kind, "is_hidden": key not in run.visible}
            for key in run.columns
        ],
        "rows": rows,
        "total": total,
        "totals": run.totals,
        "adds_up": run.adds_up,
        "scope": report_scope(run),
        "chart": chart,
        "compare": _compared(run, compare, chart) if chart and compare and run.period else None,
        "ignored": [],
    }


def _period_data(period):
    return {"start": period.start.isoformat(), "end": period.end.isoformat()} if period else None


def _compared(run, how, chart):
    """The same chart about another period."""
    ahead = run.definition["date"] in ("start_date", "due_date")
    before = period_before(run.period, run.definition["period"]["key"], run.reader.today, how, whole=ahead)
    other = ReportRun(run.definition, run.reader, period=before)
    tree = (other.tree(MAX_ROWS) if other.groups else other.plain()) if _has_bars(other) else []
    found = other.chart(tree, keys={row["key"] for row in chart["rows"]})
    others = {"others": found["others"]} if "others" in found else {}
    return {**_period_data(before), "total": found["total"], "rows": found["rows"], **others}


def _has_bars(run):
    return run.definition["chart"]["kind"] not in ("number", "table") and (run.groups or run.source.names_rows)


def report_scope(run):
    """How many of the workspace's projects this report could look at."""
    reader = run.reader
    borrows_work = any(
        run.source.number(part).borrowed and run.source.number(part).borrowed.source == "work_items"
        for part in run.parts
    )
    projects = Project.objects.filter(workspace=reader.workspace)
    if run.source.key == "work_items":
        projects = projects.filter(archived_at__isnull=True)
    ids = set(projects.values_list("id", flat=True))
    about_work = run.source.key == "work_items" or borrows_work
    seen = reader.work_projects if about_work else reader.hours_projects
    return {"seen": len(ids if seen is None else ids & seen), "all": len(ids)}


def count_rows(definition, reader):
    """How many rows a file of this report would have, without the total."""
    return ReportRun(definition, reader).rows.count(definition["groups"])


def all_rows(run, limit=MAX_ROWS):
    """Every row of the lowest level, for files."""
    if run.groups:
        return (row for row in run.tree(limit) if row["level"] == len(run.groups))
    return run.plain_in_chunks()


# What's behind a number


def report_records(definition, reader, keys, column, *, limit=50, offset=0):
    run = ReportRun(definition, reader)
    number = run.source.number(column) if isinstance(column, str) else None
    if number is None:
        raise ReportError("Pick a number to look behind.", "column")
    if not reader.sees(run.source, number):
        raise ReportError(NO_ACCESS, "column", status=403)
    # A report without groups has a row for each record, and its key is the record's id
    keys = _read_keys(run, keys)
    if run.groups:
        run.rows.with_keys(run.groups, keys)
    elif keys and isinstance(run.rows, RecordRows):
        run.rows.items = [item for item in run.rows.items if item["id"] == keys[0]]
    elif keys:
        run.rows.rows = run.rows.rows.filter(pk=keys[0])
    if number.who in ("money", "cost"):
        # The lists behind amounts need the rows from here
        from plane.utils.reporting.money_records import money_records

        return money_records(run, number, limit, offset)
    parts = number.share_of or (number.key,)
    raw = run.rows.level([], parts)[()]
    total, results = run.rows.records(column, limit, offset)
    is_borrowed = isinstance(run.rows, RecordRows)
    return {
        "kind": run.rows.record_kind(column) if is_borrowed else run.source.key,
        "column": column,
        "value": share(*(raw[key] for key in parts)) if number.share_of else raw[column],
        "parts": {key: raw[key] for key in parts} if number.share_of else None,
        "total": total,
        "results": results,
    }


def _read_keys(run, keys):
    kinds = [run.source.fact(group).kind for group in run.groups] or ["record"]
    if not isinstance(keys, list) or len(keys) > len(kinds):
        raise _bad_keys()
    return [_read_key(kind, key) for kind, key in zip(kinds, keys)]


def _read_key(kind, key):
    if key is None and kind != "record":
        return None
    if kind == "bool" and isinstance(key, bool):
        return key
    if kind != "bool" and isinstance(key, str) and "\x00" not in key:
        if kind == "time":
            try:
                return date.fromisoformat(key)
            except ValueError:
                raise _bad_keys()
        if kind not in ("client", "project", "person", "record"):
            return key
        if _uuid(key):
            return _uuid(key)
    raise _bad_keys()


def _bad_keys():
    return ReportError("We couldn't find this number. Load the report again.", "keys")
