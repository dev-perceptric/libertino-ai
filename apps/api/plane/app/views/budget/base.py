# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""What the budget endpoints share: who can open a budget, and what an answer may hold."""

# Django imports
from django.utils import timezone

# Third party imports
from rest_framework import serializers, status
from rest_framework.exceptions import PermissionDenied
from rest_framework.response import Response

# Module imports
from plane.app.permissions import ROLE
from plane.app.views.base import BaseAPIView
from plane.db.models import Budget, BudgetKind, BudgetState, StageKind
from plane.utils.budget import client_price_of, decimals, round_money
from plane.utils.budget_periods import today_in
from plane.utils.client_portal import person_name
from plane.utils.deals import DealError, locked_deal
from plane.utils.modules import NeedsModule
from plane.utils.money import Money
from plane.utils.time_tracking import team_project_ids

TEAM = [ROLE.ADMIN, ROLE.MEMBER]
# The ones to look at first
ATTENTION = ["over", "nearly", "past_end", ""]


def refuse(message, **extra):
    raise serializers.ValidationError({"error": message, **extra})


class ConflictError(Exception):
    """Someone has to look before this can be saved."""

    def __init__(self, **payload):
        super().__init__(payload["error"])
        self.payload = payload


def amount_text(amount, currency):
    """Amounts travel as text with the cents of their currency, so nothing is lost on the way."""
    return None if amount is None else str(round_money(amount, currency))


def check_price(price, currency, field="price"):
    if price is not None and not decimals(currency) and price != price.to_integral_value():
        refuse(f"{currency} has no cents. Use a whole number.", field=field)


def refuse_proposed(budget):
    """For what only an agreed budget has, such as time, months and a project."""
    if budget.state == BudgetState.PROPOSED:
        refuse("This budget belongs to a deal that's still open. Change it on the deal.")


class ReaderSerializer(serializers.Serializer):
    """The reader's own day, and the first day of their week, where Sunday is 0."""

    today = serializers.DateField(required=False)
    week_start = serializers.IntegerField(min_value=0, max_value=6, default=1)
    # Which month of a retainer to show. Left out: the one with today in it
    period = serializers.UUIDField(required=False)


class BudgetBaseView(NeedsModule, BaseAPIView):
    module = "budgets"
    reader_class = ReaderSerializer

    def initial(self, request, *args, **kwargs):
        super().initial(request, *args, **kwargs)
        self.money = Money(request.user, kwargs["slug"])
        reader = self.reader_class(data=request.query_params)
        reader.is_valid(raise_exception=True)
        self.today = reader.validated_data.get("today") or timezone.now().date()
        self.week_start = reader.validated_data["week_start"]
        self.period_id = reader.validated_data.get("period")

    def handle_exception(self, exc):
        if isinstance(exc, ConflictError):
            return Response(exc.payload, status=status.HTTP_409_CONFLICT)
        if isinstance(exc, DealError):
            return Response(exc.payload, status=exc.status)
        return super().handle_exception(exc)

    def budgets(self):
        """Budgets this person can open."""
        return self.with_relations(self.money.budgets())

    @staticmethod
    def with_relations(budgets):
        return budgets.select_related("workspace", "client__workspace", "project", "owner")

    def get_budget(self, budget_id):
        """Also the one of an open deal, for people who can open that deal."""
        agreed = self.budgets().filter(pk=budget_id).first()
        return agreed or self.with_relations(self.money.proposed_budgets()).get(pk=budget_id)

    def budget_to_change(self, budget_id, is_locked_when_finished=True, for_update=False):
        """``for_update`` makes others wait, so nobody hands it to someone else between this check and the change."""
        budgets = self.budgets().select_for_update(of=("self",)) if for_update else self.budgets()
        budget = budgets.filter(pk=budget_id).first()
        if budget is None:
            return self.proposed_to_change(budget_id, is_locked_when_finished, for_update)
        if not self.money.changes(budget):
            raise PermissionDenied("Only the owner of this budget and admins can change it.")
        if is_locked_when_finished and budget.state == BudgetState.FINISHED:
            refuse("This budget is finished. Reopen it to change it.")
        return budget

    def proposed_to_change(self, budget_id, is_locked_when_lost, for_update):
        """The budget of an open deal. ``for_update`` holds the deal first, so nobody wins it in the meantime."""
        budget = self.with_relations(self.money.proposed_budgets()).get(pk=budget_id)
        self.check_deal(budget.deal)
        if for_update:
            self.check_deal(locked_deal(self.money.slug, budget.deal.id, self.request.user))
            Budget.objects.select_for_update().get(pk=budget_id)
            budget = self.get_budget(budget_id)
            if budget.state != BudgetState.PROPOSED:
                raise ConflictError(
                    code="changed",
                    error="This deal was won a moment ago. Look at its budget before you change it.",
                    changed_by="",
                    budget=self.detail_data(budget_id),
                )
        if is_locked_when_lost and budget.deal.stage.kind == StageKind.LOST:
            refuse("This deal is lost. Reopen it first.")
        return budget

    def check_deal(self, deal):
        if not self.money.changes_deal(deal):
            raise PermissionDenied("Only the owner of this deal and admins can change it.")

    def deals_of(self, budgets):
        """The deals these budgets came from, by budget id, for as far as this person can open them."""
        deals = self.money.deals().filter(budget__in=budgets).values_list("budget_id", "id", "name")
        return {budget_id: {"id": str(deal_id), "name": name} for budget_id, deal_id, name in deals}

    def can_place_time(self, budget):
        """Putting time on a line takes knowing what it was for, so it's for people in the project."""
        return bool(
            self.money.sees(budget)
            and budget.project_id
            and (self.money.is_admin or budget.project_id in team_project_ids(self.request.user, self.money.slug))
        )

    def day_there(self, budget):
        """The day a change of a retainer counts from. The reader's own, as long as it can be today somewhere."""
        there = today_in(budget.workspace)
        return self.today if abs((self.today - there).days) <= 1 else there


def hours_data(sums):
    return {
        "worked_minutes": sums.worked,
        "used_minutes": sums.used_minutes,
        "planned_minutes": sums.planned_minutes,
        "left_minutes": sums.left_minutes,
        # Used, and not approved yet
        "waiting_minutes": sums.waiting_minutes,
    }


MONEY = ("total", "used", "earned", "left", "invoiced", "to_invoice", "on_drafts")


def money_data(sums, names=MONEY):
    return {name: amount_text(getattr(sums, name), sums.budget.currency) for name in names}


def period_data(sums, with_money):
    """The month of a retainer that these sums are for."""
    period = sums.period
    if period is None:
        return None
    return {
        "id": str(period.id),
        "starts_on": period.starts_on,
        "ends_on": period.ends_on,
        "state": period.state,
        "is_current": period.starts_on <= sums.today <= period.ends_on,
        "previous_id": str(sums.previous.id) if sums.previous else None,
        "next_id": str(sums.next.id) if sums.next else None,
        "own_minutes": sums.own_minutes,
        "rolled_minutes": sums.rolled_minutes,
        "extra_minutes": sums.extra_minutes,
        **(money_data(sums, ("fee", "extra")) if with_money else {}),
    }


def settings_data(budget):
    """What only people who can change the budget have to know."""
    return {
        "closes_after_days": budget.closes_after_days,
        "is_first_by_day": budget.is_first_by_day,
        "warn_first": budget.warn_first,
        "warn_second": budget.warn_second,
        "client_sees": budget.client_sees,
        "client_sees_names": budget.client_sees_names,
        "client_sees_notes": budget.notes_shared_since is not None,
        "client_sees_planned_hours": budget.client_sees_planned_hours,
        "tells_client": budget.tells_client,
    }


def attention_order(row):
    """Sorts answers of ``budget_data``: what needs a look first, then the newest."""
    return row["state"] != BudgetState.ACTIVE, ATTENTION.index(row["attention"])


def budget_data(budget, sums, with_money, can_edit=None, deal=None):
    """One budget. Without access to money, everything about amounts is left out.

    ``can_edit`` is only another answer than ``with_money`` on the budget of an open deal.
    """
    return {
        "id": str(budget.id),
        "number": budget.number,
        "name": budget.name,
        "state": budget.state,
        "client_id": str(budget.client_id),
        "client_name": budget.client.name,
        "project_id": str(budget.project_id) if budget.project_id else None,
        "project_name": budget.project.name if budget.project else None,
        "currency": budget.currency,
        "starts_on": budget.starts_on,
        "ends_on": budget.ends_on,
        "finished_on": budget.finished_on,
        "owner_id": str(budget.owner_id) if budget.owner_id else None,
        "owner_name": person_name(budget.owner) if budget.owner else None,
        "kind": budget.kind,
        "every": budget.every,
        "paused_from": budget.paused_from,
        "paused_until": budget.paused_until,
        "period": period_data(sums, with_money),
        "attention": sums.attention(with_money),
        "can_edit": with_money if can_edit is None else can_edit,
        "deal": deal,
        **hours_data(sums),
        # What's used in two parts: of the planned hours or the total, and on lines that have none
        "used_of_planned_minutes": sums.used_of_planned_minutes,
        "used_open_minutes": sums.used_open_minutes,
        # On top of the planned hours, and work that isn't billed
        "over_minutes": sums.over_minutes,
        "included_minutes": sums.included_minutes,
        "included_left_minutes": sums.included_left_minutes,
        **(
            {
                **money_data(sums, (*MONEY, "used_of_total", "used_open")),
                "po_number": budget.po_number,
                "note": budget.note,
                "nothing_more_on": budget.nothing_more_on,
                "nothing_more_note": budget.nothing_more_note,
                **settings_data(budget),
            }
            if with_money
            else {}
        ),
    }


def line_data(sums, with_money, upcoming=None):
    """One line. In a retainer it's how it was agreed for the month that's shown."""
    line, row = sums.line, getattr(sums, "row", None)
    price = row.price if row else line.price
    return {
        "id": str(line.id),
        "section_id": str(line.section_id) if line.section_id else None,
        "name": line.name,
        "text": line.text,
        "kind_id": str(line.kind_id) if line.kind_id else None,
        "billing": line.billing,
        "has_ceiling": line.has_ceiling,
        "quantity": None if line.quantity is None else str(line.quantity),
        "unit": line.unit,
        "is_closed": line.closed_at is not None,
        "version": line.version,
        "when_used_up": line.when_used_up,
        **hours_data(sums),
        "given_away_minutes": sums.given_away_minutes,
        **(
            {
                **money_data(sums),
                "price": amount_text(price, sums.currency),
                # Without a price of its own, it follows what the client usually pays
                "client_price": amount_text(client_price_of(row.service if row else line), sums.currency),
                "discount": str(line.discount),
                # Hours past the ceiling that aren't billed
                "over_minutes": sums.over_minutes,
            }
            if with_money
            else {}
        ),
        **(month_data(sums, with_money, upcoming) if sums.budget.kind == BudgetKind.RETAINER else {}),
    }


def month_data(sums, with_money, upcoming):
    """What a line of a retainer has on top: its rules, where its hours come from, and what it changes to."""
    line, row = sums.line, getattr(sums, "row", None)
    month = row and {
        "own_minutes": sums.own_minutes,
        "rolled_minutes": sums.rolled_minutes,
        "extra_minutes": sums.extra_minutes,
        "sources": [{"starts_on": starts_on, "minutes": minutes} for starts_on, minutes in sums.sources],
        "correction": correction_data(row, with_money),
        "worked_out_minutes": sums.hours.worked_out,
        **(money_data(sums, ("fee", "extra")) if with_money else {}),
    }
    return {
        "unused": line.unused,
        "unused_lasts": line.unused_lasts,
        "extra": line.extra,
        # Empty: the line isn't in the month that's shown
        "month": month,
        "upcoming": upcoming_data(upcoming, sums, with_money),
    }


def correction_data(row, with_money):
    if row.corrected_minutes is None:
        return None
    return {
        "minutes": row.corrected_minutes,
        "by": person_name(row.corrected_by) if row.corrected_by else None,
        "at": row.corrected_at,
        **({"note": row.correction_note} if with_money else {}),
    }


def upcoming_data(terms, sums, with_money):
    if terms is None:
        return None
    row = sums.row
    shown = {name: terms[name] for name in ("unused", "unused_lasts", "extra")}
    quantity = None if terms["quantity"] is None else str(terms["quantity"])
    if not with_money:
        # Someone who sees no prices doesn't hear that one changes either
        is_same = row and quantity == str(row.quantity) and all(getattr(row, name) == shown[name] for name in shown)
        return None if is_same else {"starts_on": terms["starts_on"], "quantity": quantity, **shown}
    return {
        "starts_on": terms["starts_on"],
        "quantity": quantity,
        **shown,
        "price": amount_text(terms["price"], sums.currency),
        "discount": str(terms["discount"]),
    }
