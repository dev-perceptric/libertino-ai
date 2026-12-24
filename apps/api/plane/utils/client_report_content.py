# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""What's in a report for a client: finished work, what's coming, their hours and their invoices.

It all comes from the functions the portal uses, so a report never says more than the portal. ``gather`` looks
everything up once. The copies for people with and without invoices, and the draft for the team, are made from that.
"""

# Python imports
import hashlib
import json
from datetime import datetime, time, timedelta
from zoneinfo import ZoneInfo

# Django imports
from django.db.models import Exists, OuterRef, Q, Sum

# Module imports
from plane.db.models import (
    Billing,
    Budget,
    BudgetKind,
    BudgetState,
    InvoiceKind,
    InvoiceLine,
    MilestoneState,
    ReviewDecision,
)
from plane.utils.budget import approved_time, live_time
from plane.utils.budget_periods import today_in
from plane.utils.client_portal import ClientStatus, client_status, portal_settings_data, visible_client_items
from plane.utils.milestones import visible_milestones
from plane.utils.modules import module_on
from plane.utils.portal_budget import (
    ClientLine,
    client_line_data,
    client_periods,
    handles_money,
    hours_lines,
    shown_minutes,
    visible_budgets,
)
from plane.utils.portal_invoices import client_invoices, client_row, standings

PARTS = ("done", "coming", "milestones", "reviews", "hours", "invoices")
# Only for people at the client who handle invoices
MONEY_PARTS = ("invoices",)
MONEY_KEYS = ("money", "currency")
MAX_ITEMS = 100
# Work that's due this long after the period is still coming
COMING_DAYS = timedelta(days=30)


class Contents:
    """Looks up everything a report could show. Nothing here is hidden yet."""

    def __init__(self, report):
        self.report = report
        self.client = report.client
        self.workspace = report.workspace
        self.first, self.last = report.first_day, report.last_day
        self.today = today_in(self.workspace)
        self.zone = ZoneInfo(self.workspace.timezone)
        self.sees_budgets = module_on(self.workspace.slug, "budgets")

    def parts(self) -> dict[str, dict]:
        """By key, without the ones that have nothing in them."""
        found = {}
        for key in PARTS:
            rows = getattr(self, key)()
            if key == "hours" and rows:
                found[key] = {"budgets": rows}
            elif rows:
                left = {"more": len(rows) - MAX_ITEMS} if len(rows) > MAX_ITEMS else {}
                found[key] = {"items": rows[:MAX_ITEMS], **left}
        return found

    # Work

    def in_scope(self, rows):
        """Of a report about some budgets only the projects of those."""
        if self.report.is_whole_client:
            return rows
        return rows.filter(project__in=Budget.objects.filter(pk__in=self.report.budget_ids).values("project_id"))

    def day(self, moment) -> str:
        return moment.astimezone(self.zone).date().isoformat()

    def work(self):
        items = self.in_scope(visible_client_items([self.client.id])).select_related("project")
        return items.prefetch_related(None).order_by("issue__name", "id")

    def item(self, item, day, **fields) -> dict:
        return {"id": str(item.id), "name": item.issue.name, "project": item.project.name, "date": day, **fields}

    def done(self):
        start, end = (day_start(day, self.zone) for day in (self.first, self.last + timedelta(days=1)))
        items = self.work().filter(
            issue__state__group="completed", issue__completed_at__gte=start, issue__completed_at__lt=end
        )
        return [
            self.item(item, self.day(item.issue.completed_at))
            for item in items.order_by("issue__completed_at", "id")
            if client_status(item) == ClientStatus.DONE
        ]

    def coming(self):
        """Work that has started, or that's due soon after the period. What waits for a review has its own part."""
        soon = Q(issue__state__group="started") | Q(issue__target_date__lte=self.last + COMING_DAYS)
        items = self.work().filter(soon).exclude(issue__state__group__in=["completed", "cancelled"])
        rows = [
            self.item(item, item.issue.target_date and item.issue.target_date.isoformat(), status=status)
            for item in items
            if (status := client_status(item)) in (ClientStatus.IN_PROGRESS, ClientStatus.RECEIVED)
        ]
        return sorted(rows, key=lambda row: (row["date"] is None, row["date"]))

    def reviews(self):
        items = self.work().filter(has_open_round=True).prefetch_related("rounds")
        return [
            {"id": str(item.id), "name": item.issue.name, "date": self.day(asked[-1].created_at)}
            for item in items
            if client_status(item) == ClientStatus.NEEDS_REVIEW
            and (asked := [review for review in item.rounds.all() if review.decision not in ReviewDecision.values])
        ]

    def milestones(self):
        dates = {"date__gte": self.first, "date__lte": self.last + COMING_DAYS}
        rows = self.in_scope(visible_milestones([self.client.id])).filter(**dates).order_by("date", "created_at")
        return [
            {
                "id": str(row.id),
                "name": row.name,
                "date": row.date.isoformat(),
                "is_done": row.state == MilestoneState.DONE,
            }
            for row in rows
        ]

    # Budgets and invoices

    def budgets(self):
        """The ones the client can open, less what a report about some budgets is not about."""
        if not self.sees_budgets:
            return []
        budgets = visible_budgets([self.client.id]).exclude(starts_on__gt=self.last)
        if not self.report.is_whole_client:
            budgets = budgets.filter(pk__in=self.report.budget_ids)
        return list(budgets.select_related("client__workspace", "workspace").order_by("created_at"))

    def hours(self):
        budgets = self.budgets()
        months = client_periods(budgets, self.today)
        # The sums, and whether the days of this report are only a part of them
        shown = []
        for budget in budgets:
            if budget.kind != BudgetKind.RETAINER:
                shown += [(sums, True) for sums in months[budget.id]]
                continue
            # A month or a week is in the report of the days it ends in, so no hour is in two reports
            whole = [sums for sums in months[budget.id] if self.first <= sums.period.ends_on <= self.last]
            around = [sums for sums in months[budget.id] if sums.period.starts_on <= self.last <= sums.period.ends_on]
            shown += [(sums, False) for sums in whole] or [(sums, True) for sums in around]
        in_days = self.minutes_in_days([sums for sums, is_partly in shown if is_partly])
        return [
            self.budget(sums, in_days if is_partly else None)
            for sums, is_partly in shown
            if not is_partly or self.is_about(sums, in_days)
        ]

    def is_about(self, sums, in_days) -> bool:
        """A one-off budget that's over isn't in every report after it."""
        if sums.period or sums.budget.state != BudgetState.FINISHED:
            return True
        ended = sums.budget.ends_on
        return bool(ended and self.first <= ended <= self.last) or any(
            in_days.get(line.line.line.id) for line in hours_lines(sums)
        )

    def minutes_in_days(self, sums_of) -> dict:
        """What the client reads of the days of this report, by line."""
        lines, wanted = {}, Q(pk__in=[])
        for sums in sums_of:
            own = {line.line.line.id: line for line in hours_lines(sums)}
            lines.update(own)
            since = {"date__gte": sums.period.starts_on} if sums.period else {}
            wanted |= Q(service__in=own, **since)
        if not lines:
            return {}
        entries = live_time().filter(approved_time()).filter(wanted, date__lte=self.last).order_by()
        found = entries.values_list("service_id").annotate(
            before=Sum("billable_minutes", filter=Q(date__lt=self.first), default=0),
            inside=Sum("billable_minutes", filter=Q(date__gte=self.first), default=0),
        )
        # The first hours count first, so what's past the limit is the end of it
        return {line_id: shown_minutes(minutes, lines[line_id].limit)[1] for line_id, *minutes in found}

    def budget(self, sums, in_days) -> dict:
        budget = sums.budget
        with_money = handles_money(budget, [], is_preview=True)
        return {
            "id": str(budget.id),
            "name": budget.name,
            "kind": str(budget.kind),
            "first": sums.period.starts_on.isoformat() if sums.period else None,
            "last": sums.period.ends_on.isoformat() if sums.period else None,
            **({"currency": budget.currency} if with_money else {}),
            "lines": [
                self.line(line, in_days, with_money) for line in sums.lines if line.line.billing != Billing.NOT_BILLED
            ],
        }

    @staticmethod
    def line(line, in_days, with_money) -> dict:
        data = {**client_line_data(line, with_money), "billing": str(line.line.billing)}
        if line.line.billing != Billing.HOURS:
            return data
        used = ClientLine(line).used if in_days is None else in_days.get(line.line.id, 0)
        return {**data, "used_minutes": used, "used_so_far_minutes": data["used_minutes"]}

    def waiting_minutes(self) -> int:
        """Hours of these days that still wait for approval, so the client doesn't read them. Only for the team."""
        lines = Q(service__budget__in=self.budgets(), service__billing=Billing.HOURS)
        waiting = live_time().filter(~approved_time()).filter(lines, date__range=(self.first, self.last))
        return waiting.aggregate(total=Sum("billable_minutes", default=0))["total"]

    def invoices(self):
        invoices = client_invoices([self.client.id]).filter(date__range=(self.first, self.last))
        if not self.report.is_whole_client:
            # As in ``Invoice.readable_by``: every budget on it is in the report, and there's at least one
            lines = InvoiceLine.objects.filter(invoice=OuterRef("pk"), budget__isnull=False)
            ours = Q(budget__in=self.report.budget_ids)
            invoices = invoices.filter(Exists(lines.filter(ours)), ~Exists(lines.exclude(ours)))
        invoices = list(invoices.order_by("date", "number"))
        stands = standings([invoice for invoice in invoices if invoice.kind == InvoiceKind.INVOICE])
        named = ("id", "kind", "number", "date", "due_date", "currency", "total", "still_to_pay", "state")
        # Only when it's so: a payment on its way, or one that went back and isn't explained yet
        sometimes = ("corrects_number", "on_its_way", "is_on_hold")
        rows = []
        for invoice in invoices:
            row = client_row(invoice, stands.get(invoice.id), self.today)
            rows.append({key: row[key] for key in (*named, *sometimes) if row[key] not in (None, False)})
        return rows


def day_start(day, zone):
    return datetime.combine(day, time.min, tzinfo=zone)


def gather(report) -> dict:
    """Everything for this report, with what's hidden marked. It's what the writer sees of a draft."""
    contents = Contents(report)
    parts, hidden = contents.parts(), set(report.hidden)
    for key, part in parts.items():
        for row in part.get("items") or part["budgets"]:
            row["is_hidden"] = f"{key}:{row['id']}" in hidden
    return {
        "agency": portal_settings_data(report.workspace)["name"],
        "client": report.client.name,
        "first_day": report.first_day.isoformat(),
        "last_day": report.last_day.isoformat(),
        "text": report.text,
        "parts": [
            {"key": part["key"], "is_hidden": part["is_hidden"], **parts[part["key"]]}
            for part in report.parts
            if part["key"] in parts
        ],
    }


def copy_of(found: dict, *, with_money: bool) -> dict:
    """What the client gets of a draft: without what's hidden, and without amounts for people who don't handle them."""
    parts = []
    for part in found["parts"]:
        if part["is_hidden"] or (part["key"] in MONEY_PARTS and not with_money):
            continue
        name = "budgets" if "budgets" in part else "items"
        rows = [_without(row, with_money) for row in part[name] if not row["is_hidden"]]
        if rows:
            parts.append({**{key: value for key, value in part.items() if key != "is_hidden"}, name: rows})
    return {**found, "parts": parts}


def _without(row, with_money):
    left_out = ("is_hidden",) if with_money else ("is_hidden", *MONEY_KEYS)
    row = {key: value for key, value in row.items() if key not in left_out}
    if "lines" in row and not with_money:
        row["lines"] = [{key: value for key, value in line.items() if key not in MONEY_KEYS} for line in row["lines"]]
    return row


def copies_of(found: dict) -> tuple[dict, dict]:
    """The full copy and the plain one."""
    return copy_of(found, with_money=True), copy_of(found, with_money=False)


def seen_of(found: dict) -> str:
    """Changes when anything the client gets does. Whoever publishes says what they saw with it."""
    return hashlib.sha256(json.dumps(copies_of(found), sort_keys=True).encode()).hexdigest()[:16]


def is_empty(found: dict) -> bool:
    return not found["parts"]


def things_in(found: dict) -> set[str]:
    """Everything that can be hidden, as "part:id"."""
    return {f"{part['key']}:{row['id']}" for part in found["parts"] for row in part.get("items") or part["budgets"]}
