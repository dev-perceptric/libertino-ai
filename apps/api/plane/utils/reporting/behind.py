# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""What's behind a number: the time, budgets, invoices or deals that add up to it.

Time in projects someone isn't on counts in a number they may see. In the list it's one line with how much, so the
list adds up and never names work they can't open.
"""

# Python imports
from dataclasses import dataclass, field

# Django imports
from django.db.models import Count, F, Sum

# Module imports
from plane.db.models import Invoice, Service, TimeEntry
from plane.utils.budget import ZERO
from plane.utils.reporting.clients import with_client
from plane.utils.reporting.periods import ReportError
from plane.utils.reporting.query import HoursRows
from plane.utils.reporting.questions import money_data

NO_LIST = "There's no list behind this number."


def not_there():
    return ReportError("We couldn't find this number. Load the page again.", "row", status=404)


@dataclass
class Behind:
    # hours, budgets, invoices, deals, or money for a mix of time, fees and invoices
    kind: str
    # The number itself, with what's hidden
    value: object
    total: int
    # Gives the records from one place up to another
    page: object = field(repr=False)
    hidden: dict | None = None

    def data(self, column: str, limit: int, offset: int) -> dict:
        return {
            "kind": self.kind,
            "column": column,
            "value": self.value,
            "total": self.total,
            "results": self.page(offset, offset + limit),
            "hidden": self.hidden,
        }


def listed(kind: str, rows: list[dict], value) -> Behind:
    """For lists that are short enough to make in one go."""
    return Behind(kind, value, len(rows), lambda start, end: rows[start:end])


def hours_behind(hours: HoursRows, column: str = "minutes") -> Behind:
    """The entries of a report about hours, which only has time this person can read."""
    value = hours.level([], [column])[()][column]
    total = hours.rows.annotate(part=hours.numbers[column](hours)).filter(part__gt=0).count()
    return Behind("hours", value, total, lambda start, end: hours.records(column, end - start, start)[1])


def entries_behind(reader, entries) -> Behind:
    """Time that was picked some other way, such as by the lines of a budget."""
    readable = entries.filter(project_id__in=reader.projects)
    behind = hours_behind(hours_of(reader, readable))
    others = entries.exclude(project_id__in=reader.projects).aggregate(count=Count("id"), minutes=Sum("minutes"))
    if others["count"]:
        behind.value += others["minutes"]
        behind.hidden = others
    return behind


def hours_of(reader, entries) -> HoursRows:
    hours = HoursRows(reader, "date", None)
    hours.rows = with_client(entries, reader.clients, "issue__client_items")
    return hours


# Money


def in_currency(amount, currency) -> dict:
    return {"value": money_data(amount, currency)}


def budget_row(budget, slug, **more) -> dict:
    return {
        "id": str(budget.id),
        "name": budget.name,
        "client": budget.client.name,
        "url": f"/{slug}/budgets/{budget.id}/",
        **more,
    }


def ready_behind(reader, ready, currency: str) -> Behind:
    """``ready`` are the budgets of ``ready_to_invoice``."""
    ready = sorted((row for row in ready if row.budget.currency == currency), key=lambda row: -row.amount)
    rows = [
        budget_row(
            row.budget, reader.workspace.slug, minutes=row.minutes, **in_currency(row.amount, row.budget.currency)
        )
        for row in ready
    ]
    return listed("budgets", rows, money_data(sum((row.amount for row in ready), ZERO), currency))


def invoice_row(invoice, amount, slug, **more) -> dict:
    return {
        "id": str(invoice.id),
        "name": invoice.number,
        "client": invoice.client.name,
        "date": invoice.date and invoice.date.isoformat(),
        "url": f"/{slug}/invoices/{invoice.id}/",
        **more,
        **in_currency(amount, invoice.currency),
    }


def open_behind(reader, found, currency: str) -> Behind:
    """``found`` are the invoices of ``open_invoices``."""
    found = [row for row in found if row.invoice.currency == currency]
    rows = [
        invoice_row(
            row.invoice,
            row.left,
            reader.workspace.slug,
            due=row.invoice.due_date and row.invoice.due_date.isoformat(),
            days_late=row.days_late,
        )
        for row in found
    ]
    return listed("invoices", rows, money_data(sum((row.left for row in found), ZERO), currency))


def invoiced_behind(reader, rows, currency: str) -> Behind:
    """``rows`` are those of ``invoiced_rows``. Whoever sees the sum can open each of them."""
    rows = sorted((row for row in rows if row.currency == currency), key=lambda row: row.day, reverse=True)

    def page(start, end):
        invoices = _invoices(reader, [row.source_id for row in rows[start:end]])
        return [
            invoice_row(invoices[row.source_id], row.amount, reader.workspace.slug)
            for row in rows[start:end]
            if row.source_id in invoices
        ]

    return Behind("invoices", money_data(sum((row.amount for row in rows), ZERO), currency), len(rows), page)


def _invoices(reader, ids) -> dict:
    invoices = Invoice.readable_by(reader.user, reader.workspace.slug).filter(id__in=ids)
    return invoices.select_related("client").in_bulk()


def earned_behind(reader, rows, currency: str) -> Behind:
    """``rows`` are those of ``earned_rows``: time, fees by the day, and what was invoiced on its own."""
    rows = [row for row in rows if row.currency == currency]
    hidden_ids = _hidden_entries(reader, rows)
    shown = [row for row in rows if row.source_id not in hidden_ids]
    shown.sort(key=lambda row: (row.day, str(row.line_id), str(row.source_id)), reverse=True)
    hidden = [row for row in rows if row.source_id in hidden_ids]
    behind = Behind(
        "money",
        money_data(sum((row.amount for row in rows), ZERO), currency),
        len(shown),
        lambda start, end: _earned_data(reader, shown[start:end]),
    )
    if hidden:
        behind.hidden = {
            "count": len(hidden),
            "minutes": sum(row.minutes for row in hidden),
            "amount": money_data(sum((row.amount for row in hidden), ZERO), currency),
        }
    return behind


def _is_time(row) -> bool:
    return row.source in ("time", "extra")


def _hidden_entries(reader, rows) -> set:
    """Time in projects this person isn't on."""
    timed = [row for row in rows if _is_time(row)]
    if not timed or reader.hours_projects is None:
        return set()
    days = (min(row.day for row in timed), max(row.day for row in timed))
    entries = TimeEntry.objects.filter(service__in={row.line_id for row in timed}, date__range=days)
    return set(entries.exclude(project_id__in=reader.projects).values_list("id", flat=True))


def _earned_data(reader, rows) -> list[dict]:
    lines = Service.objects.select_related("budget__client", "budget__project")
    lines = lines.in_bulk({row.line_id for row in rows})
    timed = TimeEntry.objects.filter(id__in=[row.source_id for row in rows if _is_time(row)])
    entries = {}
    if timed:
        found = hours_of(reader, timed)
        page = found.record_page(found.rows.annotate(part=F("minutes")))
        entries = {row["id"]: row for row in found.record_data(page)}
    invoices = _invoices(reader, [row.source_id for row in rows if row.source == "invoice"])
    return [_earned_row(reader, row, lines[row.line_id], entries, invoices) for row in rows]


def _earned_row(reader, row, line, entries, invoices) -> dict:
    budget, slug = line.budget, reader.workspace.slug
    data = {
        "id": f"{row.line_id}:{row.source}:{row.source_id or row.day.isoformat()}",
        # time, fee, invoice, or rest for a finished price nobody worked on
        "source": "time" if _is_time(row) else row.source,
        "date": row.day.isoformat(),
        "name": line.name,
        "line": line.name,
        "budget": budget.name,
        "client": budget.client.name,
        "project": budget.project.name if budget.project_id else None,
        "url": f"/{slug}/budgets/{budget.id}/",
        "minutes": row.minutes,
        **in_currency(row.amount, row.currency),
    }
    if row.source == "fee":
        data["last"] = row.last.isoformat()
    elif row.source == "invoice":
        # One they can't open has no number here
        invoice = invoices.get(row.source_id)
        data.update(name=invoice and invoice.number, url=invoice and f"/{slug}/invoices/{invoice.id}/")
    elif entry := entries.get(str(row.source_id)):
        data.update(
            name=entry["work_item"], person=entry["person"], project=entry["project"], url=entry["url"] or data["url"]
        )
    return data
