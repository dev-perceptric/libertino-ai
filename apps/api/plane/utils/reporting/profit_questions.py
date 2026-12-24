# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Do you make a profit, and which clients do? For people who see all money. Nothing here says what one person costs."""

# Python imports
from dataclasses import dataclass
from decimal import Decimal
from functools import cached_property
from uuid import UUID

# Django imports
from django.db.models import Sum

# Module imports
from plane.db.models import PersonCost
from plane.utils.budget import ZERO, round_money
from plane.utils.reporting.behind import earned_behind, not_there, profit_behind, spent_behind
from plane.utils.reporting.measures import ResultMeasure, waiting_minutes
from plane.utils.reporting.money_questions import add_up, amounts, money_bars
from plane.utils.reporting.money_rows import Spent, cells, currencies_of, earned_rows, months, profit_of, spent_rows
from plane.utils.reporting.questions import (
    Action,
    Answer,
    Chart,
    Column,
    Note,
    Question,
    Row,
    Sentence,
    money_data,
    whole_percent,
)
from plane.utils.time_tracking import entries_with_client

NOBODY = "none"


@dataclass(frozen=True)
class ClientResult:
    """What one client earned and cost in one currency."""

    # Empty: work for no client
    client_id: UUID | None
    currency: str
    earned: list
    spent: Spent
    # There's more than one currency in what this client earned and cost, so there's no profit
    has_more: bool

    @property
    def key(self) -> str:
        return f"{self.client_id or NOBODY}:{self.currency}"

    @cached_property
    def numbers(self):
        return profit_of(self.earned, self.spent, self.currency)

    @property
    def profit(self) -> Decimal | None:
        return None if self.has_more else self.numbers.profit


def number_cells(numbers, has_profit: bool) -> dict:
    """The columns of a row or a total. What there's nothing to say about is left out."""
    currency = numbers.currency
    found = {"earned": money_data(numbers.earned, currency), "cost": money_data(numbers.cost, currency)}
    if has_profit:
        found["profit"] = money_data(numbers.profit, currency)
        if numbers.margin is not None:
            found["margin"] = str(numbers.margin)
        if numbers.hour_brought_in is not None:
            found["price_per_hour"] = money_data(round_money(numbers.hour_brought_in, currency), currency)
    return found


class Result:
    """What was earned and spent on some days, by client."""

    def __init__(self, reader, earned, spent, for_clients: bool):
        self.reader = reader
        if for_clients:
            # Work for no client isn't one of them
            spent = spent.only(lambda row: row.client_id)
        self.earned, self.spent = earned, spent

    @cached_property
    def clients(self) -> list[ClientResult]:
        """The workspace's currency first, then who made the most."""
        found, own = [], self.reader.workspace.currency
        for client_id, (earned, spent) in cells(self.earned, self.spent, lambda row: row.client_id).items():
            has_more = len(currencies_of(earned, spent)) > 1
            for currency in {row.currency for row in (*earned, *spent.rows) if row.amount}:
                found.append(ClientResult(client_id, currency, earned, spent, has_more))
        return sorted(
            found,
            key=lambda row: (
                *(row.currency != own, row.currency, row.client_id is None, row.has_more),
                *(-(row.profit or ZERO), self.name(row).casefold(), row.key),
            ),
        )

    def name(self, row) -> str:
        return self.reader.clients.companies[row.client_id].name if row.client_id else ""

    def in_currency(self, currency) -> tuple[list, Spent, bool]:
        """What the clients with this currency earned and spent, and whether that makes a profit."""
        rows = [row for row in self.clients if row.currency == currency]
        ids = {row.client_id for row in rows}
        earned = [row for row in self.earned if row.client_id in ids]
        return earned, self.spent.only(lambda row: row.client_id in ids), not any(row.has_more for row in rows)

    def totals(self) -> list[dict]:
        currencies = dict.fromkeys(row.currency for row in self.clients)
        found = []
        for currency in currencies:
            earned, spent, has_profit = self.in_currency(currency)
            found.append(number_cells(profit_of(earned, spent, currency), has_profit))
        return found


class ProfitQuestion(Question):
    needs = ("budgets",)
    records = ("earned", "cost", "profit")
    for_clients = False

    def may_see(self, reader):
        return reader.money.sees_all

    def scope(self, reader):
        """Whoever may open it sees the money of every project."""
        everything = reader.scope()["all"]
        return {"seen": everything, "all": everything}

    @staticmethod
    def budgets(reader):
        return list(reader.money_budgets().select_related("client__workspace"))

    def rows(self, reader, spans) -> tuple[list, Spent]:
        earned = earned_rows(self.budgets(reader), spans, reader.today)
        return earned, spent_rows(reader.workspace.slug, spans, reader.today)

    def result(self, reader, first, last) -> Result:
        return Result(reader, *self.rows(reader, [(first, last)]), self.for_clients)

    def behind(self, reader, first, last, client, row, column, currency):
        result = self.result(reader, first, last)
        if row:
            found = next((client for client in result.clients if client.key == row), None)
            if found is None:
                raise not_there()
            earned, spent, currency = found.earned, found.spent, found.currency
        else:
            earned, spent, _ = result.in_currency(currency)
        if column == "earned":
            return earned_behind(reader, earned, currency)
        if column == "cost":
            return spent_behind(reader, spent, currency)
        return profit_behind(reader, earned, spent, currency)

    def table(self, reader, first, last, result, sentence, chart, notes=()) -> Answer:
        slug, rows = reader.workspace.slug, []
        for client in result.clients:
            data = {"client": result.name(client)} if client.client_id else {}
            data.update(number_cells(client.numbers, not client.has_more))
            if client.has_more:
                data["problem"] = "currencies"
            url = f"/{slug}/clients/{client.client_id}/" if client.client_id else None
            rows.append(Row(client.key, data, url, "loss" if (client.profit or ZERO) < 0 else None))
        without = [row["name"] for row in ResultMeasure.people_without(result.spent)]
        actions = [Action("see_budgets", f"/{slug}/budgets/")]
        if without or sentence.key == "no_costs":
            actions.insert(0, Action("set_costs", f"/{slug}/settings/members/"))
        return Answer(
            sentence,
            [
                *(Column("client", "text"), Column("earned", "money"), Column("cost", "money")),
                *(Column("profit", "money"), Column("margin", "percent"), Column("price_per_hour", "money")),
                Column("problem", "code"),
            ],
            rows,
            totals=result.totals(),
            notes=[*self.notes(reader, first, last, without), *notes],
            chart=chart,
            actions=actions,
        )

    def notes(self, reader, first, last, without) -> list[Note]:
        """What isn't in it, and why."""
        slug, notes = reader.workspace.slug, []
        if waiting := waiting_minutes(self.budgets(reader), [(first, last)]):
            notes.append(Note("waiting", {"minutes": waiting}, f"/{slug}/approvals/"))
        if without:
            # Only their names. How long they worked would be a step to what they cost
            notes.append(Note("no_cost", {"names": without, "count": len(without)}))
        if loose := self.minutes_without_budget(reader, first, last):
            url = f"/{slug}/invoices/?tab=ready" if "billing" in reader.modules else None
            notes.append(Note("no_budget", {"minutes": loose}, url))
        return notes

    @staticmethod
    def minutes_without_budget(reader, first, last) -> int:
        """Hours for clients that earned nothing here. Your own work never does, so it isn't in it."""
        entries = entries_with_client(reader.workspace.slug).filter(service=None, date__range=(first, last))
        found = entries.order_by().values_list("item_client_id", "project_id").annotate(total=Sum("minutes"))
        client_of = reader.clients.client_id
        return sum(minutes for client_id, project_id, minutes in found if client_of(client_id, project_id))

    @staticmethod
    def has_costs(reader) -> bool:
        return PersonCost.objects.filter(workspace=reader.workspace).exists()


class Profitable(ProfitQuestion):
    key, group = "profit", "money"

    def answer(self, reader, first, last, client=None):
        spans = months(last)
        by_month = self.rows(reader, spans)
        starts = [day for day, _ in spans]
        if first in starts and last == spans[-1][1]:
            # Whole months that are in the chart anyway, so nothing is read twice
            place = starts.index(first)
            earned, spent = by_month
            earned, spent = [row for row in earned if row.span >= place], spent.only(lambda row: row.span >= place)
            result = Result(reader, earned, spent, self.for_clients)
        else:
            result = self.result(reader, first, last)
        chart = self.columns(reader, spans, *by_month)
        return self.table(reader, first, last, result, self.sentence(reader, result), chart)

    def sentence(self, reader, result) -> Sentence:
        earned, spent = (
            [(row.currency, row.amount) for row in rows if row.amount] for rows in (result.earned, result.spent.rows)
        )
        said = {"earned": amounts(earned, reader), "spent": amounts(spent, reader)}
        if not earned:
            return Sentence("nothing_earned", {"spent": said["spent"]}) if spent else Sentence("nothing")
        currencies = currencies_of(result.earned, result.spent)
        if spent and len(currencies) > 1:
            return Sentence("currencies", said)
        if not self.has_costs(reader):
            return Sentence("no_costs", {"earned": said["earned"]})
        currency = said["earned"][0]["currency"]
        if not spent:
            said["spent"] = [money_data(ZERO, currency)]
        if len(currencies) > 1:
            return Sentence("currencies", said)
        numbers = profit_of(result.earned, result.spent, currency)
        if numbers.profit < 0:
            return Sentence("lost", {**said, "lost": [money_data(-numbers.profit, currency)]})
        if numbers.profit * 100 < numbers.earned:
            return Sentence("small", {**said, "profit": [money_data(numbers.profit, currency)]})
        return Sentence("made", {**said, "margin": whole_percent(numbers.profit, numbers.earned)})

    @staticmethod
    def columns(reader, spans, earned, spent) -> Chart | None:
        """Two columns for each month, in the workspace's currency or else the first there is."""
        rows = {"earned": earned, "cost": spent.rows}
        found = {row.currency for part in rows.values() for row in part if row.amount}
        if not found:
            return None
        own = reader.workspace.currency
        shown = own if own in found else min(found)
        series = []
        for key, part in rows.items():
            sums = add_up((row.span, row.amount) for row in part if row.currency == shown)
            points = [
                {"key": day.isoformat(), "name": None, "value": money_data(sums[place], shown)["amount"]}
                for place, (day, _) in enumerate(spans)
            ]
            series.append({"key": key, "points": points})
        others = amounts(((row.currency, row.amount) for row in earned if row.currency != shown), reader)
        return Chart("columns", "money", series, shown, others)


class ClientProfit(ProfitQuestion):
    key, group = "client_profit", "clients"
    for_clients = True

    def answer(self, reader, first, last, client=None):
        result = self.result(reader, first, last)
        known = [row for row in result.clients if not row.has_more]
        # Only clients who pay in the same currency can be compared
        shown = [row for row in known if row.currency == known[0].currency]
        others = {row.client_id for row in result.clients} - {row.client_id for row in shown}
        notes = [Note("other_currencies", {"count": len(others)})] if shown and others else []
        chart = money_bars(
            reader, "profit", ((row.client_id, result.name(row), row.currency, row.profit) for row in known)
        )
        return self.table(reader, first, last, result, self.sentence(reader, result, shown), chart, notes)

    def sentence(self, reader, result, shown) -> Sentence:
        if not result.clients:
            return Sentence("none")
        if not self.has_costs(reader):
            return Sentence("no_costs")
        if not shown:
            return Sentence("currencies")

        def amount(value):
            return [money_data(value, shown[0].currency)]

        best, worst = shown[0], shown[-1]
        if len(shown) == 1:
            if best.profit < 0:
                return Sentence("one_loss", {"worst": result.name(best), "loss": amount(-best.profit)})
            return Sentence("one", {"best": result.name(best), "amount": amount(best.profit)})
        if best.profit <= 0 and worst.profit < 0:
            return Sentence("all_lost", {"worst": result.name(worst), "loss": amount(-worst.profit)})
        said = {"best": result.name(best), "amount": amount(best.profit), "worst": result.name(worst)}
        if worst.profit < 0:
            return Sentence("loss", {**said, "loss": amount(-worst.profit)})
        return Sentence("some", {**said, "least": amount(worst.profit)})


PROFIT_QUESTIONS = (Profitable, ClientProfit)
