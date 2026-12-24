# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""What the charts on a dashboard count."""

# Python imports
from collections import defaultdict
from datetime import datetime, time, timedelta
from decimal import Decimal
from functools import cached_property

# Django imports
from django.db import models
from django.db.models import Count, Exists, OuterRef, Q, Subquery, Sum
from django.utils import timezone

# Module imports
from plane.db.models import ClientWorkItem, Issue, IssueAssignee, Project, User, Workspace
from plane.utils.budget import entry_worths
from plane.utils.client_portal import ClientStatus, client_items, client_status, person_name
from plane.utils.reporting.clients import with_client
from plane.utils.reporting.measures import CHART_KINDS, MEASURES, picked
from plane.utils.reporting.money_rows import months
from plane.utils.reporting.periods import ReportError, period_before, week_of
from plane.utils.time_tracking import ProjectClients, entries_with_client, is_workspace_admin, team_project_ids

# How far back a chart by week goes, this week included
WEEKS = 5
# A year can touch this many
MAX_WEEKS = 54


class Measure(models.TextChoices):
    OPEN = "open"
    DONE = "done"
    WAITING = "waiting"
    LATE = "late"
    HOURS = "hours"
    WORTH = "worth"
    # About money and the team, see plane.utils.reporting.measures
    EARNED = "earned"
    COST = "cost"
    PROFIT = "profit"
    MARGIN = "margin"
    PRICE_PER_HOUR = "price_per_hour"
    EARNED_AND_COST = "earned_and_cost"
    INVOICED = "invoiced"
    TO_INVOICE = "to_invoice"
    UNPAID = "unpaid"
    OVERDUE = "overdue"
    BUSY = "busy"
    HOURS_LEFT = "hours_left"
    ATTENTION = "attention"
    OPEN_DEALS = "open_deals"


class Split(models.TextChoices):
    CLIENT = "client"
    PERSON = "person"
    PROJECT = "project"
    STATUS = "status"
    WEEK = "week"
    BUDGET = "budget"
    MONTH = "month"


TIME_MEASURES = {Measure.HOURS, Measure.WORTH}
# These are about now, whatever the period
NOW_MEASURES = {Measure.OPEN, Measure.WAITING, Measure.LATE, *(key for key, row in MEASURES.items() if row.is_now)}


def can_split(measure, split):
    if measure in MEASURES:
        return split in MEASURES[measure].splits if split else MEASURES[measure].can_be_whole
    if split == Split.STATUS:
        return measure == Measure.OPEN
    if split == Split.WEEK:
        return measure in {Measure.DONE, *TIME_MEASURES}
    return split not in {Split.BUDGET, Split.MONTH}


def fitting_kinds(measure, split):
    """The ways to draw this measure, split like this."""
    if not split:
        by_split = ("number",)
    elif split in (Split.WEEK, Split.MONTH):
        by_split = ("line", "bars", "columns")
    else:
        by_split = ("bars", "donut", "list")
    kinds = MEASURES[measure].kinds if measure in MEASURES else CHART_KINDS
    return [kind for kind in by_split if kind in kinds]


def ready_made_charts():
    """What an agency wants to know every day. It's there from the start, so nobody begins with an empty page."""
    charts = [
        (Measure.OPEN, "", "number", 1),
        (Measure.WAITING, "", "number", 1),
        (Measure.LATE, "", "number", 1),
        (Measure.HOURS, "", "number", 1),
        (Measure.HOURS, Split.CLIENT, "bars", 2),
        (Measure.OPEN, Split.PERSON, "bars", 2),
        (Measure.DONE, Split.WEEK, "line", 2),
        (Measure.OPEN, Split.STATUS, "donut", 2),
    ]
    return [
        {
            "id": str(number),
            "name": "",
            "measure": str(measure),
            "split": str(split),
            "kind": kind,
            "width": width,
        }
        for number, (measure, split, kind, width) in enumerate(charts, start=1)
    ]


class ChartData:
    """The numbers for one chart, from the projects this person works in.

    ``today`` is the reader's own day and ``week_start`` the first day of their week, where Sunday is 0.
    ``period`` and ``filters`` are those of the whole dashboard. Without them a chart has its own dates.
    """

    def __init__(self, user, slug, today, week_start, period=None, filters=None):
        self.user = user
        self.slug = slug
        self.today = today
        first_day = today - timedelta(days=(today.isoweekday() - week_start) % 7)
        self.weeks = [first_day - timedelta(weeks=back) for back in reversed(range(WEEKS))]
        self.week_start = week_start
        self.period = period
        self.filters = filters or {}
        if period:
            first, last = week_of(period.start, week_start), max(period.start, min(period.end, today))
            self.weeks = [first + timedelta(weeks=ahead) for ahead in range((last - first).days // 7 + 1)]

    def answer(self, measure, split, period_key="", compare=""):
        """What ``get`` gives, with the real dates, another period to compare with, and what a chart can't follow."""
        ignored = [name for name, ids in self.filters.items() if ids and not can_filter(measure, name)]
        if measure in NOW_MEASURES or not self.period:
            ignored = [*(name for name, asked in (("period", self.period), ("compare", compare)) if asked), *ignored]
            return {**self.get(measure, split), **({"ignored": ignored} if ignored else {})}
        if split == Split.WEEK and len(self.weeks) > MAX_WEEKS:
            raise ReportError("Pick a period of up to a year for charts by week.", "period")
        answer = {**self.get(measure, split), "period": self.period_data(), **({"ignored": ignored} if ignored else {})}
        if compare:
            before = period_before(self.period, period_key, self.today, compare)
            other = ChartData(self.user, self.slug, self.today, self.week_start, before, self.filters)
            answer["compare"] = {**other.period_data(), **other.get(measure, split)}
        return answer

    def period_data(self):
        return {"start": self.period.start.isoformat(), "end": self.period.end.isoformat()}

    def get(self, measure, split):
        """The total, and a row for each part. A row without a key has no client, or nobody assigned."""
        if measure in MEASURES:
            return {**MEASURES[measure].chart(self, split), "is_now": MEASURES[measure].is_now}
        if measure == Measure.WORTH:
            return self.count_worth(split)
        count = self.count_time if measure == Measure.HOURS else self.count_work
        total, parts = count(measure, split)
        return {"total": total, "rows": self.rows(split, parts) if split else []}

    def rows(self, split, parts, names=None):
        if split == Split.MONTH:
            return [
                {"key": first.replace(day=1).isoformat(), "name": None, "value": parts.get(first.replace(day=1), 0)}
                for first, _ in self.months
            ]
        if split == Split.WEEK:
            return [{"key": day.isoformat(), "name": None, "value": parts.get(day, 0)} for day in self.weeks]
        if split == Split.STATUS:
            return [{"key": key, "name": None, "value": parts[key]} for key in ("todo", "started", "waiting")]
        names = self.names(split, [key for key in parts if key]) if names is None else names
        rows = [
            {"key": str(key) if key else None, "name": names.get(key), "value": value}
            for key, value in parts.items()
            # Neither a zero nor what nobody can work out has a bar
            if value
        ]
        return sorted(rows, key=lambda row: (-row["value"], row["name"] or ""))

    def names(self, split, ids):
        if split == Split.CLIENT:
            return {company.id: company.name for company in self.clients.companies.values()}
        if split == Split.PERSON:
            return {user.id: person_name(user) for user in User.objects.filter(id__in=ids)}
        return dict(Project.objects.filter(id__in=ids).values_list("id", "name"))

    @property
    def clients(self):
        if not hasattr(self, "_clients"):
            self._clients = ProjectClients(self.slug)
        return self._clients

    @property
    def client_names(self):
        return self.names(Split.CLIENT, ())

    @cached_property
    def reader(self):
        # The reports count what waits for a client with this class
        from plane.utils.reporting.query import Reader

        return Reader(self.user, Workspace.objects.get(slug=self.slug), self.today, self.week_start)

    @cached_property
    def months(self):
        """The months of a chart by month: those of the period, or else the last six."""
        if not self.period:
            return months(self.today)
        first, last = self.period.start, max(self.period.start, min(self.period.end, self.today))
        count = (last.year - first.year) * 12 + last.month - first.month + 1
        return [(max(start, first), min(end, self.period.end)) for start, end in months(last, count)]

    def spans(self, split):
        """The days to count, cut into months for a chart by month."""
        return self.months if split == Split.MONTH else [(self.first_day(split), self.last_day)]

    def first_day(self, split):
        if self.period:
            return self.period.start
        return self.weeks[0] if split == Split.WEEK else self.today.replace(day=1)

    @property
    def last_day(self):
        return self.period.end if self.period else self.today

    def filtered(self, rows, path, has_person):
        """Only work for the picked clients, projects and people. None stands for nobody."""
        if self.filters.get("client"):
            of_client = with_client(rows.model.objects.filter(workspace__slug=self.slug), self.clients, path)
            rows = rows.filter(id__in=of_client.filter(picked("client_key", self.filters["client"])).values("id"))
        if self.filters.get("project"):
            rows = rows.filter(picked("project_id", self.filters["project"]))
        if self.filters.get("person"):
            rows = rows.filter(has_person(self.filters["person"]))
        return rows

    def week_of(self, day):
        return max(week for week in self.weeks if week <= day)

    # Work items

    def waiting_ids(self, projects):
        """Work a client still has to look at."""
        items = client_items().filter(
            workspace__slug=self.slug, project_id__in=projects, is_shared=True, has_open_round=True
        )
        return {item.issue_id for item in items if client_status(item) == ClientStatus.NEEDS_REVIEW}

    def work(self, measure, split, projects):
        issues = Issue.issue_objects.filter(workspace__slug=self.slug, project_id__in=projects)
        issues = self.filtered(issues, "client_items", _assigned_to)
        if measure == Measure.WAITING:
            return issues.filter(id__in=self.waiting_ids(projects))
        if measure == Measure.DONE:
            # The day follows the reader's timezone, which the view turned on
            start, end = (
                timezone.make_aware(datetime.combine(day, time.min))
                for day in (self.first_day(split), self.last_day + timedelta(days=1))
            )
            return issues.filter(state__group="completed", completed_at__gte=start, completed_at__lt=end)
        issues = issues.exclude(state__group__in=["completed", "cancelled"])
        return issues.filter(target_date__lt=self.today) if measure == Measure.LATE else issues

    def count_work(self, measure, split):
        projects = team_project_ids(self.user, self.slug)
        issues = self.work(measure, split, projects).order_by()
        total = issues.count()
        parts = defaultdict(int)
        if split == Split.CLIENT:
            item_client = ClientWorkItem.objects.filter(issue_id=OuterRef("pk"), company__deleted_at__isnull=True)
            rows = (
                issues.annotate(item_client_id=Subquery(item_client.values("company_id")[:1]))
                .values("item_client_id", "project_id")
                .annotate(count=Count("id"))
            )
            for row in rows:
                parts[self.clients.client_id(row["item_client_id"], row["project_id"])] += row["count"]
        elif split == Split.PERSON:
            # Work that two people share counts for both
            assigned = IssueAssignee.objects.filter(issue__in=issues.values("id")).order_by()
            for row in assigned.values("assignee_id").annotate(count=Count("issue_id", distinct=True)):
                parts[row["assignee_id"]] = row["count"]
            parts[None] = total - assigned.values("issue_id").distinct().count()
        elif split == Split.PROJECT:
            for row in issues.values("project_id").annotate(count=Count("id")):
                parts[row["project_id"]] = row["count"]
        elif split == Split.STATUS:
            waiting = self.waiting_ids(projects)
            parts["waiting"] = issues.filter(id__in=waiting).count()
            parts["started"] = issues.filter(state__group="started").exclude(id__in=waiting).count()
            parts["todo"] = total - parts["waiting"] - parts["started"]
        elif split == Split.WEEK:
            for completed_at in issues.values_list("completed_at", flat=True):
                parts[self.week_of(timezone.localtime(completed_at).date())] += 1
        return total, parts

    # Time

    def count_time(self, measure, split):
        fields = ["item_client_id", "project_id", "user_id", *(["date"] if split == Split.WEEK else [])]
        parts = defaultdict(int)
        total = 0
        for row in self.time(split).order_by().values(*fields).annotate(minutes=Sum("minutes")):
            parts[self.time_key(split, row)] += row["minutes"]
            total += row["minutes"]
        return total, parts

    def time(self, split):
        """Admins see everyone's time here, as they do on the Time page."""
        entries = entries_with_client(self.slug).filter(date__gte=self.first_day(split), date__lte=self.last_day)
        if not is_workspace_admin(self.user, self.slug):
            entries = entries.filter(project_id__in=team_project_ids(self.user, self.slug))
        return self.filtered(entries, "issue__client_items", lambda people: picked("user_id", people))

    def time_key(self, split, row):
        if split == Split.CLIENT:
            return self.clients.client_id(row["item_client_id"], row["project_id"])
        if split == Split.WEEK:
            return self.week_of(row["date"])
        return {Split.PERSON: row["user_id"], Split.PROJECT: row["project_id"]}.get(split)

    def count_worth(self, split):
        """What time is worth, in the workspace's currency. Other currencies are never added to it."""
        currency = Workspace.objects.values_list("currency", flat=True).get(slug=self.slug)
        entries = self.time(split)
        worths = entry_worths(entries, self.clients, self.today)
        totals = defaultdict(Decimal)
        parts = defaultdict(Decimal)
        for row in entries.values("id", "item_client_id", "project_id", "user_id", "date"):
            paid_in, amount = worths.get(row["id"], (currency, 0))
            totals[paid_in] += amount
            if paid_in == currency:
                parts[self.time_key(split, row)] += amount
        return {
            "total": float(totals.pop(currency, 0)),
            "rows": self.rows(split, {key: float(value) for key, value in parts.items()}) if split else [],
            "others": [
                {"currency": paid_in, "amount": str(amount)} for paid_in, amount in sorted(totals.items()) if amount
            ],
        }


def can_filter(measure, name):
    return measure not in MEASURES or name in MEASURES[measure].filters


def _assigned_to(people):
    assigned = IssueAssignee.objects.filter(issue_id=OuterRef("pk"))
    found = Q(Exists(assigned.filter(assignee_id__in=[id for id in people if id])))
    return found | ~Exists(assigned) if None in people else found
