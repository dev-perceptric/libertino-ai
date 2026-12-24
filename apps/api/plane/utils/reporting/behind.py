# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""What's behind a number: the time, budgets, invoices or deals that add up to it.

Time in projects someone isn't on counts in a number they may see. In the list it's one line with how much, so the
list adds up and never names work they can't open.
"""

# Python imports
from dataclasses import dataclass, field, replace
from decimal import Decimal

# Django imports
from django.db.models import Count, F, Sum

# Module imports
from plane.db.models import Budget, Expense, Invoice, Project, Service, TimeEntry
from plane.utils.budget import ZERO
from plane.utils.reporting.clients import with_client
from plane.utils.reporting.money_rows import currencies_of, profit_of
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
    """``rows`` are those of ``earned_rows``: time, fees by the day, expenses, and what was invoiced on its own."""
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
    lines = lines.in_bulk({row.line_id for row in rows if row.line_id})
    budgets = Budget.objects.select_related("client", "project")
    budgets = budgets.in_bulk({row.budget_id for row in rows if not row.line_id})
    timed = TimeEntry.objects.filter(id__in=[row.source_id for row in rows if _is_time(row)])
    entries = {}
    if timed:
        found = hours_of(reader, timed)
        page = found.record_page(found.rows.annotate(part=F("minutes")))
        entries = {row["id"]: row for row in found.record_data(page)}
    invoices = _invoices(reader, [row.source_id for row in rows if row.source == "invoice"])
    texts = _texts(reader, [row.source_id for row in rows if row.source == "expense"])
    return [
        _earned_row(reader, row, lines.get(row.line_id), budgets.get(row.budget_id), entries, invoices, texts)
        for row in rows
    ]


def _texts(reader, ids) -> dict:
    """What the expenses this person can open are, by id."""
    if not ids:
        return {}
    expenses = Expense.readable_by(reader.user, reader.workspace.slug).filter(id__in=ids)
    return dict(expenses.values_list("id", "text"))


def _earned_row(reader, row, line, budget, entries, invoices, texts) -> dict:
    budget, slug = line.budget if line else budget, reader.workspace.slug
    data = {
        "id": f"{row.line_id or row.budget_id}:{row.source}:{row.source_id or row.day.isoformat()}",
        # time, fee, invoice, expense, finish for what finishing the budget did, or rest for a finished price nobody
        # worked on
        "source": "time" if _is_time(row) else row.source,
        "date": row.day.isoformat(),
        "name": line.name if line else budget.name,
        **({"line": line.name} if line else {}),
        "budget": budget.name,
        "client": budget.client.name,
        "project": budget.project.name if budget.project_id else None,
        "url": f"/{slug}/budgets/{budget.id}/",
        "minutes": row.minutes,
        **in_currency(row.amount, row.currency),
    }
    if row.source == "fee":
        data["last"] = row.last.isoformat()
    elif row.source == "expense":
        data.update(name=texts.get(row.source_id, data["name"]), url=_expenses_url(slug, budget.id))
    elif row.source == "invoice":
        # One they can't open has no number here
        invoice = invoices.get(row.source_id)
        data.update(name=invoice and invoice.number, url=invoice and f"/{slug}/invoices/{invoice.id}/")
    elif entry := entries.get(str(row.source_id)):
        data.update(
            name=entry["work_item"], person=entry["person"], project=entry["project"], url=entry["url"] or data["url"]
        )
    return data


def _expenses_url(slug, budget_id) -> str:
    return f"/{slug}/expenses/" + (f"?budget={budget_id}" if budget_id else "")


# What was spent. Nothing here says who worked or how long, because together with an amount that's what someone costs


def spent_behind(reader, spent, currency: str) -> Behind:
    """``spent`` is a ``Spent``: one row for what the hours on a line cost, one for each expense, and one for each
    project with work without a budget."""
    rows, hidden = _spent_parts(reader, spent, currency)
    return _with_hidden(
        Behind(
            "money",
            money_data(sum((row.amount for row in rows + hidden), ZERO), currency),
            len(rows),
            lambda start, end: _spent_data(reader, rows[start:end]),
        ),
        hidden,
        currency,
    )


def profit_behind(reader, earned, spent, currency: str) -> Behind:
    """What was earned, and what was spent below zero. With two currencies there's no profit, so it has no value."""
    earned_list = earned_behind(reader, earned, currency)
    costs, hidden = _spent_parts(reader, spent, currency, sign=-1)
    profit = profit_of(earned, spent, currency)

    def page(start, end):
        rows = earned_list.page(start, end) if start < earned_list.total else []
        for row in rows:
            # Who worked how long stands behind what was earned
            row.pop("minutes")
            row.pop("person", None)
        first, last = max(0, start - earned_list.total), max(0, end - earned_list.total)
        return rows + _spent_data(reader, costs[first:last])

    value = None if len(currencies_of(earned, spent)) > 1 else money_data(profit.profit, currency)
    behind = _with_hidden(Behind("money", value, earned_list.total + len(costs), page), hidden, currency)
    if earned_list.hidden:
        both = [part for part in (earned_list.hidden, behind.hidden) if part]
        behind.hidden = {
            "count": sum(part["count"] for part in both),
            "amount": money_data(sum(Decimal(part["amount"]["amount"]) for part in both), currency),
        }
    return behind


def _with_hidden(behind, hidden, currency) -> Behind:
    if hidden:
        amount = money_data(sum((row.amount for row in hidden), ZERO), currency)
        behind.hidden = {"count": len(hidden), "amount": amount}
    return behind


def _spent_parts(reader, spent, currency, sign=1):
    """The rows of one currency, the highest amount first, and those this person can't open. The hours on a line are
    one row, however many months there are."""
    people, rows = {}, []
    for row in spent.rows:
        if row.currency != currency:
            continue
        if row.source == "expense":
            rows.append(replace(row, amount=sign * row.amount))
            continue
        place = (row.budget_id, row.line_id, row.client_id, row.project_id)
        so_far = people[place].amount if place in people else ZERO
        people[place] = replace(row, amount=so_far + sign * row.amount)
    rows += people.values()
    rows.sort(key=lambda row: (-abs(row.amount), str(row.line_id), str(row.project_id), str(row.source_id)))
    readable = _texts(reader, [row.source_id for row in rows if row.source == "expense"])
    shown, hidden = [], []
    for row in rows:
        if row.source == "expense":
            can_open = row.source_id in readable
        else:
            can_open = row.budget_id or row.project_id in reader.projects
        (shown if can_open else hidden).append(row)
    return shown, hidden


def _spent_data(reader, rows) -> list[dict]:
    slug = reader.workspace.slug
    lines = Service.objects.in_bulk({row.line_id for row in rows if row.line_id})
    budgets = Budget.objects.in_bulk({row.budget_id for row in rows if row.budget_id})
    projects = Project.objects.in_bulk({row.project_id for row in rows if row.project_id})
    texts = _texts(reader, [row.source_id for row in rows if row.source == "expense"])
    found = []
    for row in rows:
        names = {
            "line": row.line_id and lines[row.line_id].name,
            "budget": row.budget_id and budgets[row.budget_id].name,
            "client": reader.clients.companies[row.client_id].name if row.client_id else None,
            "project": row.project_id and projects[row.project_id].name,
        }
        if row.source == "expense":
            data = {"id": f"spent:{row.source_id}", "source": "spent", "name": texts[row.source_id]}
            data.update(date=row.day.isoformat(), url=_expenses_url(slug, row.budget_id))
        else:
            place = row.line_id or f"{row.project_id}:{row.client_id}"
            data = {"id": f"people:{place}", "source": "people", "name": names["line"] or names["project"]}
            data["url"] = f"/{slug}/budgets/{row.budget_id}/"
            if not row.budget_id:
                data["url"] = f"/{slug}/projects/{row.project_id}/overview/"
        named = {key: name for key, name in names.items() if name}
        found.append({**data, **named, **in_currency(row.amount, row.currency)})
    return found
