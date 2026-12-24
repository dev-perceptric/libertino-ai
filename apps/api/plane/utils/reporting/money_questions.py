# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""The questions about money. All three are about today, and each says the same as the page it's about."""

# Python imports
from collections import defaultdict

# Module imports
from plane.db.models import ClientContact
from plane.utils.billing import has_address
from plane.utils.budget import ZERO
from plane.utils.invoice_sources import unplaced_hours
from plane.utils.reporting.behind import not_there, ready_behind
from plane.utils.reporting.money_now import (
    AGES,
    budgets_to_look_at,
    has_active_budgets,
    has_sent_invoices,
    open_invoices,
    ready_now,
    waiting_drafts,
)
from plane.utils.reporting.questions import (
    MAX_BARS,
    Action,
    Answer,
    Chart,
    Column,
    Note,
    Question,
    Row,
    Sentence,
    money_data,
)


def add_up(found) -> dict:
    """The sum of each currency, from pairs of a currency and an amount."""
    sums = defaultdict(lambda: ZERO)
    for currency, amount in found:
        sums[currency] += amount
    return sums


def amounts(found, reader) -> list[dict]:
    """One amount for each currency, the workspace's own first."""
    sums, own = add_up(found), reader.workspace.currency
    return [money_data(sums[key], key) for key in sorted(sums, key=lambda key: (key != own, key))]


def money_bars(reader, key: str, found) -> Chart | None:
    """Bars in one currency: the workspace's, or else the first there is. ``found`` has a key, a name, a currency and
    an amount for each part."""
    parts, names = defaultdict(lambda: ZERO), {}
    for part, name, currency, amount in found:
        parts[currency, part] += amount
        names[part] = name
    if not parts:
        return None
    currencies = sorted({currency for currency, _ in parts})
    shown = reader.workspace.currency if reader.workspace.currency in currencies else currencies[0]
    rows = [(part, amount) for (currency, part), amount in parts.items() if currency == shown and amount]
    rows.sort(key=lambda row: (-row[1], names[row[0]].casefold()))
    points = [
        {"key": str(part), "name": names[part], "value": money_data(amount, shown)["amount"]}
        for part, amount in rows[:MAX_BARS]
    ]
    others = amounts(((currency, amount) for (currency, _), amount in parts.items() if currency != shown), reader)
    return Chart("bars", "money", [{"key": key, "points": points}], shown, others)


class BudgetsToLookAt(Question):
    """Everyone sees the budgets they can open. The amounts are only there for who sees those."""

    key, group = "budgets", "money"
    needs = ("budgets",)
    has_period = False

    def answer(self, reader, first, last, client=None):
        looks = budgets_to_look_at(reader)
        columns = [Column("budget", "text"), Column("client", "text"), Column("used_minutes")]
        columns += [Column("planned_minutes"), Column("left_minutes"), Column("reason", "code")]
        if reader.money.sees_some:
            columns += [Column("total", "money"), Column("used", "money")]
        rows = [self.row(look, reader.workspace.slug) for look in looks]
        over = [
            {"key": row.key, "name": row.cells["budget"], "value": look.percent}
            for row, look in zip(rows, looks)
            if look.percent
        ]
        chart = Chart("bars", "percent", [{"key": "used", "points": over[:MAX_BARS]}]) if over else None
        if looks or has_active_budgets(reader):
            return Answer(self.sentence(looks), columns, rows, chart=chart)
        make = [Action("make_budget", f"/{reader.workspace.slug}/budgets/")] if reader.money.sees_some else []
        return Answer(Sentence("no_budgets"), columns, rows, actions=make)

    @staticmethod
    def row(look, slug):
        sums, budget = look.sums, look.budget
        cells = {"budget": budget.name, "client": budget.client.name, "used_minutes": look.used_minutes}
        if sums.planned_minutes:
            cells.update(planned_minutes=sums.planned_minutes, left_minutes=sums.planned_minutes - look.used_minutes)
        cells["reason"] = look.reason
        if look.sees_money and sums.total is not None:
            cells.update(total=money_data(sums.total, budget.currency), used=money_data(sums.used, budget.currency))
        return Row(str(budget.id), cells, f"/{slug}/budgets/{budget.id}/", "over" if look.reason == "over" else None)

    @staticmethod
    def sentence(looks):
        if not looks:
            return Sentence("fine")
        worst = looks[0]
        params = {"count": len(looks), "name": worst.budget.name}
        if worst.reason == "past_end":
            return Sentence("past_end", {**params, "date": worst.budget.ends_on.isoformat()})
        if worst.reason == "nearly":
            return Sentence("nearly", params)
        if worst.sums.over_minutes:
            return Sentence("over", {**params, "hours": worst.sums.over_minutes})
        # Within its hours, and past its amount
        over = sum((-line.left for line in worst.sums.lines if line.left is not None and line.left < 0), ZERO)
        return Sentence("over_amount", {**params, "amount": [money_data(over, worst.budget.currency)]})


class ReadyToInvoice(Question):
    key, group = "ready", "money"
    needs = ("budgets", "billing")
    has_period = False
    records = ("amount",)

    def may_see(self, reader):
        return reader.money.sees_some

    def behind(self, reader, first, last, client, row, column, currency):
        ready = ready_now(reader)
        if row:
            client_id, _, currency = row.partition(":")
            ready = [found for found in ready if str(found.budget.client_id) == client_id]
            if currency not in {found.budget.currency for found in ready}:
                raise not_there()
        return ready_behind(reader, ready, currency)

    def answer(self, reader, first, last, client=None):
        ready, slug = ready_now(reader), reader.workspace.slug
        by_client = defaultdict(list)
        for row in ready:
            by_client[row.budget.client_id, row.budget.currency].append(row)
        contacts = ClientContact.objects.filter(company__in={key for key, _ in by_client}, handles_invoices=True)
        with_contact = set(contacts.values_list("company_id", flat=True))
        rows = []
        for (client_id, currency), found in by_client.items():
            company = found[0].budget.client
            cells = {
                "client": company.name,
                "minutes": sum(row.minutes for row in found),
                "amount": money_data(sum(row.amount for row in found), currency),
            }
            # What Billing asks for before it can go out
            if not has_address(company.billing_address):
                cells["problem"] = "address"
            elif client_id not in with_contact:
                cells["problem"] = "recipient"
            rows.append(Row(f"{client_id}:{currency}", cells, f"/{slug}/clients/{client_id}/"))
        rows.sort(key=lambda row: (row.cells["client"].casefold(), row.key))
        together = amounts(((row.budget.currency, row.amount) for row in ready), reader)
        minutes = add_up((row.budget.currency, row.minutes) for row in ready)
        sentence = Sentence("some", {"amount": together, "count": len({key for key, _ in by_client})})
        columns = [Column("client", "text"), Column("minutes"), Column("amount", "money")]
        return Answer(
            sentence if ready else Sentence("none"),
            [*columns, Column("problem", "code")],
            rows,
            totals=[{"minutes": int(minutes[row["currency"]]), "amount": row} for row in together],
            notes=self.notes(reader, ready),
            chart=money_bars(
                reader,
                "amount",
                ((row.budget.client_id, row.budget.client.name, row.budget.currency, row.amount) for row in ready),
            ),
            actions=[Action("make_invoices", f"/{slug}/invoices/?tab=ready")] if ready else [],
        )

    @staticmethod
    def notes(reader, ready):
        """What isn't in it, and why."""
        slug, notes = reader.workspace.slug, []
        waiting = sum(row.waiting_minutes for row in ready)
        if waiting:
            notes.append(Note("waiting", {"minutes": waiting}, f"/{slug}/approvals/"))
        # Hours without a budget are for people who see everything
        loose = sum(row.minutes for row in unplaced_hours(slug, reader.today)) if reader.money.sees_all else 0
        if loose:
            notes.append(Note("no_budget", {"minutes": loose}, f"/{slug}/invoices/?tab=ready"))
        drafts = waiting_drafts(reader)
        if drafts:
            together = amounts(((draft.currency, amount) for draft, amount in drafts), reader)
            notes.append(Note("drafts", {"amount": together, "count": len(drafts)}, f"/{slug}/invoices/?tab=drafts"))
        return notes


class WhoOwes(Question):
    key, group = "owes", "money"
    needs = ("billing",)
    has_period = False

    def may_see(self, reader):
        return reader.money.sees_some

    def answer(self, reader, first, last, client=None):
        found, slug = open_invoices(reader), reader.workspace.slug
        rows = []
        for row in found:
            invoice = row.invoice
            cells = {"client": invoice.client.name, "number": invoice.number}
            if invoice.due_date:
                cells["due"] = invoice.due_date.isoformat()
            cells.update(days_late=row.days_late, left=money_data(row.left, invoice.currency))
            if row.on_its_way:
                cells["on_its_way"] = money_data(row.on_its_way, invoice.currency)
            rows.append(
                Row(str(invoice.id), cells, f"/{slug}/invoices/{invoice.id}/", "late" if row.days_late else None)
            )
        late = [row for row in found if row.days_late]
        actions = [Action("see_late", f"/{slug}/invoices/?tab=overdue")] if late else []
        if not found and not has_sent_invoices(reader):
            actions = [Action("make_invoices", f"/{slug}/invoices/?tab=ready")]
        columns = [Column("client", "text"), Column("number", "text"), Column("due", "date")]
        columns += [Column("days_late", "number"), Column("left", "money")]
        coming, notes = [row for row in found if row.on_its_way], []
        if coming:
            columns.append(Column("on_its_way", "money"))
            together = amounts(((row.invoice.currency, row.on_its_way) for row in coming), reader)
            notes.append(Note("on_its_way", {"amount": together, "count": len(coming)}))
        open_amounts = [(row.invoice.currency, row.left) for row in found]
        overdue = add_up((row.invoice.currency, row.left) for row in late)
        return Answer(
            self.sentence(reader, found, late),
            columns,
            rows,
            notes=notes,
            totals=[
                {"left": row, "late": money_data(overdue[row["currency"]], row["currency"])}
                for row in amounts(open_amounts, reader)
            ],
            chart=money_bars(
                reader,
                "left",
                ((row.invoice.client_id, row.invoice.client.name, row.invoice.currency, row.left) for row in found),
            ),
            actions=actions,
            more={"ages": self.ages(reader, found)},
        )

    @staticmethod
    def sentence(reader, found, late):
        if not found:
            return Sentence("none" if has_sent_invoices(reader) else "no_invoices")
        if not late:
            return Sentence("on_time", {"amount": amounts(((row.invoice.currency, row.left) for row in found), reader)})
        oldest = late[0]
        params = {"count": len(late), "client": oldest.invoice.client.name, "days": oldest.days_late}
        return Sentence(
            "late", {**params, "amount": amounts(((row.invoice.currency, row.left) for row in late), reader)}
        )

    @staticmethod
    def ages(reader, found) -> list[dict]:
        """How late the money is, one row for each currency."""
        by_age = {key: add_up((row.invoice.currency, row.left) for row in found if row.age == key) for key, _ in AGES}
        return [
            {
                "currency": row["currency"],
                **{key: money_data(sums[row["currency"]], row["currency"])["amount"] for key, sums in by_age.items()},
            }
            for row in amounts(((row.invoice.currency, row.left) for row in found), reader)
        ]


MONEY_QUESTIONS = (BudgetsToLookAt, ReadyToInvoice, WhoOwes)
