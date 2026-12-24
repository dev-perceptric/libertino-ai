# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""The questions about work and the team. There's no amount in any of these answers."""

# Python imports
from collections import defaultdict
from copy import copy
from datetime import date, timedelta
from decimal import Decimal
from uuid import UUID
from zoneinfo import ZoneInfo

# Django imports
from django.db.models import Case, CharField, Count, Max, Q, Sum, Value, When

# Module imports
from plane.db.models import (
    Billing,
    BudgetKind,
    BudgetState,
    MilestoneState,
    TimeEntry,
    WorkingHours,
    WorkingHoursState,
)
from plane.utils.approvals import Approvers
from plane.utils.budget import budget_sums, live_time
from plane.utils.client_portal import client_items, person_name
from plane.utils.left_to_plan import sees_every_maybe
from plane.utils.milestones import visible_milestones
from plane.utils.planning.access import PlanAccess
from plane.utils.planning.days import load, team_members
from plane.utils.reporting.behind import NO_LIST, entries_behind, hours_behind, not_there
from plane.utils.reporting.periods import Period, ReportError
from plane.utils.reporting.query import HoursRows, WorkItemRows
from plane.utils.reporting.questions import (
    Action,
    Answer,
    Column,
    Question,
    Row,
    Sentence,
    bars,
    percent_text,
    whole_percent,
)
from plane.utils.time_reminders import is_missing, logged_minutes
from plane.utils.working_time import WorkCalendar

# A finished budget is still compared this long after it ended
STILL_COMPARED = timedelta(days=90)
# Someone has too little to do when more than this part of their time is free
FREE = Decimal("0.4")


def is_client(client_id) -> dict:
    return {"field": "client", "op": "is", "value": [client_id]}


def hours_report(period: Period, client_id) -> dict:
    """The hours of a client, or of nobody's, for the report builder."""
    return {
        "source": "hours",
        "period": {"key": "custom", "start": period.start.isoformat(), "end": period.end.isoformat()},
        "filters": [is_client(client_id and str(client_id))],
        "groups": ["project", "work_item"],
        "columns": ["minutes", "billable_minutes"],
    }


class LongerThanPlanned(Question):
    """One-off budgets that still run or ended not long ago. Retainers start over each month."""

    key, group = "longer", "clients"
    needs = ("budgets",)
    has_period = False
    records = ("worked",)

    def answer(self, reader, first, last, client=None):
        rows = self.rows(reader)
        columns = [Column("project", "text"), Column("client", "text")]
        columns += [Column("planned"), Column("worked"), Column("over"), Column("finished", "date")]
        over = [row for row in rows if "over" in row.cells]
        if over:
            params = {"count": len(over), "name": over[0].cells["project"], "hours": over[0].cells["over"]}
            sentence = Sentence("some", params)
        else:
            sentence = Sentence("none" if rows else "no_plans")
        return Answer(sentence, columns, rows, chart=bars(over, "project", "over"))

    def budgets(self, reader):
        budgets = (
            reader.money.budgets()
            .exclude(kind=BudgetKind.RETAINER)
            .filter(state__in=[BudgetState.ACTIVE, BudgetState.FINISHED])
            .select_related("client__workspace", "workspace", "project")
        )
        budgets = list(budgets)
        finished = [budget for budget in budgets if budget.state == BudgetState.FINISHED]
        done = [budget.id for budget in finished if not (budget.finished_on or budget.ends_on)]
        last_days = dict(
            live_time()
            .filter(service__budget__in=done)
            .order_by()
            .values_list("service__budget_id")
            .annotate(last=Max("date"))
        )
        for budget in budgets:
            budget.ended = None
            if budget.state == BudgetState.FINISHED:
                days = (budget.finished_on, budget.ends_on, last_days.get(budget.id), budget.created_at.date())
                budget.ended = next(filter(None, days))
        return [row for row in budgets if not row.ended or row.ended >= reader.today - STILL_COMPARED]

    def behind(self, reader, first, last, client, row, column, currency):
        projects = self.planned_lines(reader)
        if row and row not in map(str, projects):
            raise not_there()
        asked = [budget for key, found in projects.items() if row in ("", str(key)) for budget in found]
        lines = [line.line for _, planned in asked for line in planned]
        return entries_behind(reader, live_time().filter(service__in=lines))

    def planned_lines(self, reader) -> dict:
        """By project, its budgets with their lines. Those without planned hours have nothing to compare with."""
        projects = defaultdict(list)
        for sums in budget_sums(self.budgets(reader), reader.today).values():
            planned = [line for line in sums.lines if line.planned_minutes and line.line.billing != Billing.COST]
            if planned:
                budget = sums.budget
                # Work for a client that's in no project stands on its own
                key = budget.project_id or budget.id
                projects[key].append((budget, planned))
        return projects

    def rows(self, reader):
        rows = []
        for key, found in self.planned_lines(reader).items():
            budgets, lines = [budget for budget, _ in found], [line for _, lines in found for line in lines]
            planned, worked = sum(line.planned_minutes for line in lines), sum(line.worked for line in lines)
            cells = {
                "project": budgets[0].project.name if budgets[0].project_id else budgets[0].name,
                "client": ", ".join(sorted({budget.client.name for budget in budgets})),
                "planned": planned,
                "worked": worked,
            }
            if worked > planned:
                cells["over"] = worked - planned
            if all(budget.ended for budget in budgets):
                cells["finished"] = max(budget.ended for budget in budgets).isoformat()
            slug = reader.workspace.slug
            alone = f"/{slug}/budgets/{budgets[0].id}/"
            url = alone if len(budgets) == 1 else f"/{slug}/projects/{key}/overview/"
            rows.append(Row(str(key), cells, url, "over" if worked > planned else None))
        return sorted(rows, key=lambda row: (-row.cells.get("over", 0), row.cells["project"].casefold()))


class ClientHours(Question):
    key, group = "client_hours", "clients"
    needs = ("clients", "time")
    needs_client = True
    records = ("minutes", "billable_minutes")

    def answer(self, reader, first, last, client=None):
        period = Period(first, last)
        hours = HoursRows(reader, "date", period, [is_client(client.id)])
        rows, total = self.rows(reader, hours), self.total(hours)
        if not total["minutes"]:
            sentence = Sentence("none", {"client": client.name})
        else:
            most = rows[0].cells
            # Time that isn't on a work item goes by its project
            name = most["work"] or most["project"]
            params = {"client": client.name, "hours": total["minutes"], "name": name, "most": most["minutes"]}
            sentence = Sentence("some", params)
        columns = [Column("project", "text"), Column("work", "text"), Column("minutes")]
        columns += [Column("billable_minutes"), Column("people", "number")]
        return Answer(
            sentence,
            columns,
            rows,
            totals=[total],
            chart=bars(rows, "work", "minutes"),
            actions=[Action("make_client_report", f"/{reader.workspace.slug}/clients/{client.id}/?make=report")],
            builder=hours_report(period, client.id),
        )

    def behind(self, reader, first, last, client, row, column, currency):
        hours = HoursRows(reader, "date", Period(first, last), [is_client(client.id)])
        return hours_behind(only_work(hours, row, has_lines=True), column)

    @staticmethod
    def counted(hours):
        return {
            "minutes": Sum("minutes"),
            "billable": Sum(hours.numbers["billable_minutes"](hours)),
            "people": Count("user_id", distinct=True),
        }

    def total(self, hours):
        found = hours.rows.order_by().aggregate(**self.counted(hours))
        return {
            "minutes": found["minutes"] or 0,
            "billable_minutes": found["billable"] or 0,
            "people": found["people"],
        }

    def rows(self, reader, hours):
        """Hours on a line of a budget are together. The rest goes by work item."""
        has_line = Q(service__isnull=False)
        found = (
            hours.rows.annotate(
                item=Case(
                    When(has_line, then=Value(None, output_field=CharField())),
                    default=hours.expression("work_item"),
                    output_field=CharField(),
                ),
                label=hours.label_expression,
            )
            .order_by()
            .values("project_id", "service_id", "service__name", "service__budget_id", "item")
            .annotate(name=Max("label"), **self.counted(hours))
        )
        rows = []
        for row in found:
            line = row["service_id"]
            url = f"/{reader.workspace.slug}/budgets/{row['service__budget_id']}/" if line else None
            cells = {
                "project": reader.projects[row["project_id"]].name,
                "work": row["service__name"] if line else row["name"] or "",
                "minutes": row["minutes"],
                "billable_minutes": row["billable"],
                "people": row["people"],
            }
            rows.append(Row(work_key(row["project_id"], line, row["item"]), cells, url))
        return sorted(rows, key=lambda row: (-row.cells["minutes"], row.cells["work"].casefold(), row.key))


def work_key(project_id, line_id, item) -> str:
    """Which row it is: a line in a project, a work item, or time that only has a text."""
    return f"{project_id}:line:{line_id}" if line_id else f"{project_id}:item:{item or ''}"


def only_work(hours, key: str, has_lines=False):
    """Only the time of one row, see ``work_key``."""
    if not key:
        return hours
    try:
        project_id, kind, item = key.split(":", 2)
        rows = hours.rows.filter(project_id=UUID(project_id))
        if kind == "line" and has_lines:
            rows = rows.filter(service_id=UUID(item))
        elif kind == "item":
            rows = rows.annotate(item=hours.expression("work_item"))
            rows = rows.filter(item=item) if item else rows.filter(item__isnull=True)
            rows = rows.filter(service__isnull=True) if has_lines else rows
        else:
            raise not_there()
    except ValueError:
        raise not_there()
    if not rows.exists():
        raise not_there()
    hours.rows = rows
    return hours


class ClientWork(Question):
    """What was finished. Only work from projects this person is on, as in every report about work."""

    key, group = "client_work", "clients"
    needs = ("clients",)
    needs_client = True
    records = ("minutes",)

    def scope(self, reader):
        return reader.scope(reader.work_projects)

    def answer(self, reader, first, last, client=None):
        rows = self.rows(reader, Period(first, last), client)
        params = {"client": client.name}
        if rows:
            minutes = sum(row.cells.get("minutes", 0) for row in rows)
            params = {"count": len(rows), **params, "hours": minutes}
        columns = [Column("work", "text"), Column("project", "text"), Column("date", "date")]
        if "time" in reader.modules:
            columns.append(Column("minutes"))
        return Answer(
            Sentence("some" if rows else "none", params),
            columns,
            rows,
            chart=bars(sorted(rows, key=lambda row: -row.cells.get("minutes", 0)), "work", "minutes"),
            actions=[Action("make_client_report", f"/{reader.workspace.slug}/clients/{client.id}/?make=report")],
            more={
                "reviews": self.reviews(reader, client),
                "milestones": self.milestones(reader, first, last, client),
            },
        )

    def behind(self, reader, first, last, client, row, column, currency):
        if "time" not in reader.modules:
            raise ReportError(NO_LIST, "column")
        issues = self.finished(reader, Period(first, last), client).order_by()
        if row:
            issues = [issue_id for issue_id in issues.values_list("id", flat=True) if str(issue_id) == row]
            if not issues:
                raise not_there()
        else:
            issues = issues.values("id")
        return entries_behind(reader, self.logged(issues, Period(first, last)))

    @staticmethod
    def logged(issues, period):
        """The time on these in the period. Work that began earlier has hours from before it, and those count there."""
        return TimeEntry.objects.filter(issue_id__in=issues, date__range=(period.start, period.end))

    @staticmethod
    def finished(reader, period, client):
        work = WorkItemRows(reader, "completed_at", period, [is_client(client.id)])
        return work.rows.filter(state__group="completed").annotate(day=work.day_expression)

    def rows(self, reader, period, client):
        issues = self.finished(reader, period, client)
        found = list(
            issues.order_by("-completed_at", "id").values(
                *("id", "name", "day", "project_id", "sequence_id", "project__identifier")
            )
        )
        minutes = {}
        if "time" in reader.modules:
            logged = self.logged([row["id"] for row in found], period).order_by()
            minutes = dict(logged.values_list("issue_id").annotate(total=Sum("minutes")))
        rows = []
        for row in found:
            key = f"{row['project__identifier']}-{row['sequence_id']}"
            cells = {
                "work": f"{key} {row['name']}",
                "project": reader.projects[row["project_id"]].name,
                "date": row["day"].isoformat(),
            }
            if "time" in reader.modules:
                cells["minutes"] = minutes.get(row["id"], 0)
            rows.append(Row(str(row["id"]), cells, f"/{reader.workspace.slug}/browse/{key}/"))
        return rows

    @staticmethod
    def reviews(reader, client):
        """Work that waits for a yes from the client."""
        items = client_items().filter(company=client, issue_id__in=reader.waiting_ids)
        return [
            {
                "id": str(item.issue_id),
                "name": item.issue.name,
                "project": item.project.name,
                "url": f"/{reader.workspace.slug}/browse/{item.issue.project.identifier}-{item.issue.sequence_id}/",
            }
            for item in items.select_related("project", "issue__project", "issue__state").order_by("issue__name")
        ]

    @staticmethod
    def milestones(reader, first, last, client):
        reached = visible_milestones([client.id]).filter(
            project_id__in=reader.work_projects, state=MilestoneState.DONE, date__range=(first, last)
        )
        return [
            {"id": str(row.id), "name": row.name, "project": row.project.name, "date": row.date.isoformat()}
            for row in reached.select_related("project").order_by("date", "created_at")
        ]


class Workload(Question):
    """Who has too much or too little. Everyone on the team sees the plan, so everyone sees this."""

    key, group = "workload", "team"
    needs = ("planning",)
    period = "this_week"

    def answer(self, reader, first, last, client=None):
        workspace = reader.workspace
        people = {row.member_id: row.member for row in team_members(workspace).select_related("member")}
        sees_maybe = sees_every_maybe(PlanAccess(reader.user, workspace))
        rows = []
        for user_id, found in load(workspace, people, first, last).items():
            if not found.room and not found.booked:
                continue
            cells = {"person": person_name(people[user_id]), "room": found.room, "booked": found.booked}
            if sees_maybe:
                cells["maybe"] = found.maybe
            cells["free"] = found.free
            flag = "over" if found.free < 0 else "free" if found.free > found.room * FREE else None
            rows.append(Row(str(user_id), cells, flag=flag))
        rows.sort(key=lambda row: (row.cells["free"] >= 0, abs(row.cells["free"]) * -1, row.cells["person"].casefold()))
        columns = [Column("person", "text"), Column("room"), Column("booked")]
        columns += [*([Column("maybe")] if sees_maybe else []), Column("free")]
        # Also who isn't booked at all: they have the most time
        chart = bars(rows, "person", "booked", keeps_zero=True)
        if chart:
            room = [{**point, "value": row.cells["room"]} for point, row in zip(chart.series[0]["points"], rows)]
            chart.series.append({"key": "room", "points": room})
        plan = Action("open_plan", f"/{workspace.slug}/planning/")
        return Answer(self.sentence(rows), columns, rows, chart=chart, actions=[plan])

    @staticmethod
    def sentence(rows):
        """How many there are, and the one with the most of it."""
        over, free = ([row.cells for row in rows if row.flag == flag] for flag in ("over", "free"))
        params = {}
        if over:
            params.update(over_count=len(over), over=over[0]["person"], over_hours=-over[0]["free"])
        if free:
            params.update(free_count=len(free), free=free[0]["person"], free_hours=free[0]["free"])
        return Sentence("both" if over and free else "over" if over else "free" if free else "fine", params)


def joined_days(members, workspace) -> dict:
    """The day each of these members came to the team, where the workspace is."""
    zone = ZoneInfo(workspace.timezone)
    return {row.member_id: row.created_at.astimezone(zone).date() for row in members}


def each_day(first: date, last: date) -> list[date]:
    return [first + timedelta(days=number) for number in range((last - first).days + 1)]


def no_room(workspace, people) -> tuple[Sentence, list[Action]]:
    """Why these people had no hours to fill: nobody said how much they work, or none of these were working days."""
    hours = WorkingHours.objects.filter(workspace=workspace, state=WorkingHoursState.CONFIRMED)
    if hours.filter(Q(user=None) | Q(user__in=people)).exists():
        return Sentence("no_days"), []
    return Sentence("no_room"), [Action("set_hours", f"/{workspace.slug}/settings/working-hours/")]


class Billed(Question):
    """How much of everyone's time is billed. A member sees their own line."""

    key, group = "billed", "team"
    needs = ("time",)
    records = ("minutes", "billable_minutes")

    def answer(self, reader, first, last, client=None):
        rows, room, billed = self.rows(reader, first, min(last, reader.today))
        columns = [Column("person", "text"), Column("room"), Column("minutes")]
        columns += [Column("billable_minutes"), Column("share", "percent")]
        params = {"billed": billed, "room": room, "percent": whole_percent(billed, room)}
        key = "team" if reader.is_admin else "own"
        totals = {
            "room": room,
            "minutes": sum(row.cells["minutes"] for row in rows),
            "billable_minutes": sum(row.cells["billable_minutes"] for row in rows),
        }
        actions = [Action("see_time", f"/{reader.workspace.slug}/time/?tab=everyone")] if reader.is_admin else []
        sentence = Sentence(key, params)
        if room:
            totals["share"] = percent_text(billed, room)
        else:
            sentence, first_step = no_room(reader.workspace, self.people(reader))
            actions = first_step or actions
        return Answer(
            sentence,
            columns,
            rows,
            totals=[totals],
            chart=bars(rows, "person", "share", "percent"),
            actions=actions,
        )

    def behind(self, reader, first, last, client, row, column, currency):
        last = min(last, reader.today)
        if row and row not in map(str, self.days(reader, first, last)):
            raise not_there()
        return self.time_of(reader, first, last, [row] if row else None, column)

    def time_of(self, reader, first, last, people, column="billable_minutes"):
        hours = self.hours(reader, first, last)
        if people is not None:
            hours.rows = hours.rows.filter(user__in=people)
        return hours_behind(hours, column)

    def rows(self, reader, first, last):
        """The rows, and the room and billed hours of the people who have any working hours."""
        names = reader.names("person")
        rows, all_room, all_billed = [], 0, 0
        for user_id, days in self.days(reader, first, last).items():
            room, worked, billed = (sum(numbers) for numbers in zip(*days.values()))
            cells = {"person": names.get(user_id, ""), "room": room, "minutes": worked, "billable_minutes": billed}
            if room:
                cells["share"] = percent_text(billed, room)
                all_room, all_billed = all_room + room, all_billed + billed
            rows.append(Row(str(user_id), cells))
        rows.sort(key=lambda row: (-Decimal(row.cells.get("share", -1)), row.cells["person"].casefold()))
        return rows, all_room, all_billed

    def days(self, reader, first, last) -> dict:
        """The room, the worked and the billed minutes of everyone on each day. Left out: who had none of them."""
        if last < first:
            return {}
        people, logged = self.people(reader), self.logged(reader, first, last)
        calendar = WorkCalendar(reader.workspace, set(people) | set(logged), first, last)
        found = {}
        for user_id in {**people, **logged}:
            worked = logged.get(user_id, {})
            # They can have filled in time from before they came. Of someone who left, only what they worked counts
            since = min([*worked, *([people[user_id]] if user_id in people else [])])
            until = last if user_id in people else max(worked)
            days = {}
            for day in each_day(first, last):
                minutes, billed = worked.get(day, (0, 0))
                has_hours = since <= day <= until and calendar.row(user_id, day)
                room = calendar.room(user_id, day) if has_hours else 0
                if room or minutes:
                    days[day] = (room, minutes, billed)
            if days:
                found[user_id] = days
        return found

    @staticmethod
    def people(reader):
        members = Approvers(reader.workspace).members.values()
        members = [row for row in members if reader.is_admin or row.member_id == reader.user.id]
        return joined_days(members, reader.workspace)

    @staticmethod
    def hours(reader, first, last):
        """Everyone's time for an admin. For a member their own, also from projects they left."""
        if not reader.is_admin:
            reader = copy(reader)
            reader.hours_projects = None
            # Those of the projects they're on now
            reader.__dict__.pop("projects", None)
        hours = HoursRows(reader, "date", Period(first, last))
        if not reader.is_admin:
            hours.rows = hours.rows.filter(user=reader.user)
        return hours

    def logged(self, reader, first, last):
        """Of each person, the worked and billed minutes of the days they worked."""
        hours = self.hours(reader, first, last)
        found = hours.rows.order_by().values_list("user_id", "date")
        logged = defaultdict(dict)
        for user_id, day, *minutes in found.annotate(
            total=Sum("minutes"), billable=Sum(hours.numbers["billable_minutes"](hours))
        ):
            logged[user_id][day] = tuple(minutes)
        return logged


class MissingHours(Question):
    """The same people the weekly reminder would write to. An admin sees everyone, a manager their people."""

    key, group = "missing", "team"
    needs = ("time",)
    period = "last_week"

    def answer(self, reader, first, last, client=None):
        # Today has only just begun
        rows, room, people = self.rows(reader, first, min(last, reader.today - timedelta(days=1)))
        columns = [Column("person", "text"), Column("room"), Column("minutes"), Column("missing")]
        missing = sum(row.cells["missing"] for row in rows)
        params = {"count": len(rows), "first": first.isoformat(), "last": last.isoformat(), "hours": missing}
        sentence, actions = Sentence("some", params), self.actions(reader, first, rows)
        if not room:
            sentence, actions = no_room(reader.workspace, people)
        elif not rows:
            sentence = Sentence("none")
        return Answer(sentence, columns, rows, chart=bars(rows, "person", "missing"), actions=actions)

    @staticmethod
    def actions(reader, first, rows):
        time = f"/{reader.workspace.slug}/time/"
        if any(row.key != str(reader.user.id) for row in rows):
            return [Action("see_time", f"{time}?tab=everyone")]
        return [Action("see_own_time", f"{time}?week={first.isoformat()}")] if rows else []

    @staticmethod
    def rows(reader, first, last):
        """The rows, the working time of everyone together, and everyone."""
        if last < first:
            return [], 0, []
        workspace, team = reader.workspace, Approvers(reader.workspace)
        members = [
            row
            for row in team.members.values()
            if reader.is_admin or row.member_id == reader.user.id or team.manages(reader.user, row.member_id)
        ]
        joined, names = joined_days(members, workspace), {row.member_id: person_name(row.member) for row in members}
        calendar = WorkCalendar(workspace, joined, first, last)
        logged = logged_minutes(workspace, joined, first, last)
        rows, all_room = [], 0
        for user_id, since in joined.items():
            days = [day for day in each_day(first, last) if day >= since and calendar.row(user_id, day)]
            room = sum(calendar.room(user_id, day) for day in days)
            all_room += room
            if not is_missing(logged[user_id], room):
                continue
            cells = {"person": names[user_id], "room": room, "minutes": logged[user_id]}
            cells["missing"] = room - logged[user_id]
            # An admin and their manager can open that week, and those are the ones who get here
            whose = "" if user_id == reader.user.id else f"&person={user_id}"
            rows.append(Row(str(user_id), cells, f"/{workspace.slug}/time/?week={first.isoformat()}{whose}"))
        rows.sort(key=lambda row: (-row.cells["missing"], row.cells["person"].casefold()))
        return rows, all_room, list(joined)


class OwnTime(Question):
    """Hours that aren't for a client."""

    key, group = "own_time", "team"
    needs = ("time",)
    records = ("minutes",)

    def behind(self, reader, first, last, client, row, column, currency):
        return hours_behind(only_work(HoursRows(reader, "date", Period(first, last), [is_client(None)]), row))

    def answer(self, reader, first, last, client=None):
        period = Period(first, last)
        hours = HoursRows(reader, "date", period, [is_client(None)])
        everything = reader.entries(first, last).aggregate(total=Sum("minutes", default=0))["total"]
        found = (
            hours.rows.annotate(item=hours.expression("work_item"), label=hours.label_expression)
            .order_by()
            .values("project_id", "item")
            .annotate(name=Max("label"), total=Sum("minutes"))
        )
        rows, projects = [], defaultdict(int)
        for row in found:
            project = reader.projects[row["project_id"]].name
            projects[project] += row["total"]
            cells = {"project": project, "work": row["name"] or "", "minutes": row["total"]}
            cells["share"] = percent_text(row["total"], everything)
            rows.append(Row(work_key(row["project_id"], None, row["item"]), cells))
        rows.sort(key=lambda row: (-row.cells["minutes"], row.cells["work"].casefold(), row.key))
        own, slug = sum(projects.values()), reader.workspace.slug
        sentence = Sentence("none" if everything else "no_time")
        if own:
            name = min(projects, key=lambda name: (-projects[name], name.casefold()))
            sentence = Sentence("some", {"hours": own, "percent": whole_percent(own, everything), "name": name})
        columns = [Column("project", "text"), Column("work", "text"), Column("minutes")]
        return Answer(
            sentence,
            [*columns, Column("share", "percent")],
            rows,
            totals=[{"minutes": own, **({"share": percent_text(own, everything)} if everything else {})}],
            chart=bars(rows, "work", "minutes"),
            actions=[Action("see_own_time", f"/{slug}/time/")],
            builder=hours_report(period, None),
        )


WORK_QUESTIONS = (LongerThanPlanned, ClientHours, ClientWork, Workload, Billed, MissingHours, OwnTime)
