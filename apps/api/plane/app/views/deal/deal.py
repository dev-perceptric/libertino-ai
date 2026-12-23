# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""The deals: the board, the list, and one of them."""

# Python imports
from calendar import monthrange
from collections import defaultdict

# Django imports
from django.db import transaction
from django.db.models import Exists, OuterRef, Q

# Third party imports
from rest_framework import serializers, status
from rest_framework.response import Response

# Module imports
from plane.app.permissions import allow_permission
from plane.app.views.deal.base import TEAM, DealBaseView
from plane.db.models import BudgetKind, DealStep, StageKind
from plane.utils import deals
from plane.utils.api import asked_page
from plane.utils.deal_data import DealRows
from plane.utils.deal_steps import step_order
from plane.utils.deal_value import column_totals

COLUMN_LENGTH = 50
MAX_COLUMN_LENGTH = 500
SORTS = ("name", "client", "value", "chance", "owner", "next_step", "expected_close", "days")
BAD_AMOUNT = "Use an amount of 0 or more."
BAD_KIND = "Pick one-off or by the month."
BAD_MONTHS = "Pick between 1 and 120 months, or leave it empty."
BAD_CHANCE = "Use a chance between 0 and 100."


def texts(message, *kinds):
    """The same message, whatever is wrong with a field."""
    return dict.fromkeys(kinds or ("required", "null", "blank", "invalid"), message)


class DealFieldsSerializer(serializers.Serializer):
    name = serializers.CharField(max_length=120, error_messages=texts("Give the deal a name."))
    owner_id = serializers.UUIDField(required=False, error_messages=texts("Pick someone from the team."))
    rough_value = serializers.DecimalField(
        max_digits=14,
        decimal_places=2,
        min_value=0,
        required=False,
        allow_null=True,
        error_messages=texts(BAD_AMOUNT, "invalid", "min_value"),
    )
    expected_close = serializers.DateField(required=False, allow_null=True, error_messages=texts("Pick a date."))


class PeopleSerializer(serializers.Serializer):
    """The whole list."""

    user_ids = serializers.ListField(
        child=serializers.UUIDField(error_messages=texts("Pick someone from the team.")),
        error_messages=texts("Pick who's on this deal.", "required", "null", "not_a_list"),
    )


class NewDealSerializer(DealFieldsSerializer):
    client_id = serializers.UUIDField(required=False, allow_null=True, error_messages=texts(deals.PICK_A_CLIENT))
    # Makes a new client, who is a lead until a deal is won
    client_name = serializers.CharField(max_length=80, required=False, allow_blank=True, allow_null=True)
    stage_id = serializers.UUIDField(required=False, error_messages=texts("Pick one of the open stages."))


class DealSerializer(DealFieldsSerializer):
    client_id = serializers.UUIDField(required=False, error_messages=texts(deals.PICK_A_CLIENT))
    # Empty: the one of the stage
    chance = serializers.IntegerField(
        min_value=0,
        max_value=100,
        required=False,
        allow_null=True,
        error_messages=texts(BAD_CHANCE, "invalid", "min_value", "max_value"),
    )
    currency = serializers.RegexField(r"^[A-Z]{3}$", required=False, error_messages=texts("Pick a currency."))
    source = serializers.CharField(max_length=80, required=False, allow_blank=True)
    main_contact_id = serializers.UUIDField(required=False, allow_null=True)


class MoveSerializer(serializers.Serializer):
    stage_id = serializers.UUIDField(error_messages=texts("Pick one of the open stages."))


class KindSerializer(serializers.Serializer):
    kind = serializers.ChoiceField(
        choices=BudgetKind.choices, error_messages=texts(BAD_KIND, "required", "null", "invalid_choice")
    )
    # Of a retainer it's one month. Only as long as no service has a price
    amount = DealFieldsSerializer().fields["rough_value"]
    months = serializers.IntegerField(
        min_value=1,
        max_value=120,
        required=False,
        allow_null=True,
        error_messages=texts(BAD_MONTHS, "invalid", "min_value", "max_value"),
    )


class FilterSerializer(serializers.Serializer):
    """What narrows down the deals. The names are also what a saved view keeps."""

    state = serializers.ChoiceField(choices=[*StageKind.values, "all"], required=False)
    stage = serializers.UUIDField(required=False)
    owner = serializers.UUIDField(required=False)
    client = serializers.UUIDField(required=False)
    closes = serializers.ChoiceField(
        choices=["late", "this_month", "next_month", "this_quarter", "none"], required=False
    )
    late_steps = serializers.BooleanField(required=False)
    search = serializers.CharField(max_length=120, required=False, allow_blank=True)


class ListSerializer(FilterSerializer):
    sort = serializers.ChoiceField(choices=[*SORTS, *(f"-{sort}" for sort in SORTS)], required=False)
    # Whose main contact this person is. The page of a contact asks for it, and no saved view does
    contact = serializers.UUIDField(required=False)


class BoardSerializer(FilterSerializer):
    # How many deals of each stage. "Show more" on the board asks for more of them
    limit = serializers.IntegerField(min_value=1, max_value=MAX_COLUMN_LENGTH, required=False)


def _months(day, first, count):
    """The first and last day of ``count`` months, starting ``first`` months from the one of this day."""
    start = day.year * 12 + day.month - 1 + first
    end = start + count - 1
    year, month = end // 12, end % 12 + 1
    return day.replace(year=start // 12, month=start % 12 + 1, day=1), day.replace(
        year=year, month=month, day=monthrange(year, month)[1]
    )


def closing_when(closes, today):
    if closes == "none":
        return Q(expected_close__isnull=True)
    if closes == "late":
        return Q(expected_close__lt=today, stage__kind=StageKind.OPEN)
    months = {"this_month": (0, 1), "next_month": (1, 1), "this_quarter": (-((today.month - 1) % 3), 3)}
    return Q(expected_close__range=_months(today, *months[closes]))


def filtered(found, filters, today):
    for name in ("stage", "owner", "client"):
        if name in filters:
            found = found.filter(**{f"{name}_id": filters[name]})
    if "closes" in filters:
        found = found.filter(closing_when(filters["closes"], today))
    if filters.get("late_steps"):
        late = DealStep.objects.filter(deal=OuterRef("pk"), done_at__isnull=True, due_on__lt=today)
        found = found.filter(Exists(late))
    if search := filters.get("search", "").strip():
        found = found.filter(Q(name__icontains=search) | Q(client__name__icontains=search))
    return found


class DealsEndpoint(DealBaseView):
    @allow_permission(TEAM, level="WORKSPACE")
    def get(self, request, slug):
        """The list, newest first. Values are worked out here, so any other order needs all deals at once."""
        page = asked_page(request)
        filters = self.checked(ListSerializer, data=request.query_params)
        found = filtered(self.deals(), filters, self.today)
        state = filters.get("state", StageKind.OPEN)
        if state != "all":
            found = found.filter(stage__kind=state)
        if "contact" in filters:
            found = found.filter(main_contact_id=filters["contact"])
        found = found.order_by("-created_at", "-id")
        total, sort = found.count(), filters.get("sort")
        found = list(found if sort else found[page])
        rows = DealRows(found, self.money, self.today)
        if sort:
            found = self.sort(found, rows, sort)[page]
        return Response({"results": [rows.row(deal) for deal in found], "total": total})

    def sort(self, found, rows, sort):
        """Deals without a value for this column come last, whichever way it's sorted."""
        is_down, by = sort.startswith("-"), sort.removeprefix("-")
        if by == "value":
            return self.sort_by_value(found, rows, is_down)
        key = {
            "name": lambda deal: deal.name.casefold(),
            "client": lambda deal: deal.client.name.casefold(),
            "chance": rows.chance,
            "owner": lambda deal: deal.owner and f"{deal.owner.first_name} {deal.owner.last_name}".casefold(),
            "next_step": lambda deal: (step := rows.next_steps[deal.id]) and step.due_on,
            "expected_close": lambda deal: deal.expected_close,
            "days": rows.days_in_stage,
        }[by]
        return in_order(found, key, is_down)

    def sort_by_value(self, found, rows, is_down):
        """Two currencies can't be compared, so each keeps its own part. The workspace's own comes first."""
        values, own = rows.values, self.workspace.currency
        ordered = in_order(found, lambda deal: values[deal.id].counts_as, is_down)
        return sorted(
            ordered,
            key=lambda deal: (
                values[deal.id].counts_as is None,
                values[deal.id].currency != own,
                values[deal.id].currency,
            ),
        )

    @allow_permission(TEAM, level="WORKSPACE")
    def post(self, request, slug):
        data = self.checked(NewDealSerializer)
        deal = deals.create_deal(by=request.user, workspace=self.workspace, money=self.money, data=data)
        return self.detail(deal.id, status.HTTP_201_CREATED)


def in_order(found, key, is_down):
    keys = {deal.id: key(deal) for deal in found}
    known = [deal for deal in found if keys[deal.id] is not None]
    known.sort(key=lambda deal: keys[deal.id], reverse=is_down)
    return known + [deal for deal in found if keys[deal.id] is None]


class DealBoardEndpoint(DealBaseView):
    @allow_permission(TEAM, level="WORKSPACE")
    def get(self, request, slug):
        """A column for each open stage, with what's in it added up per currency."""
        if not self.money.sees_some:
            return Response({"can_create": False, "columns": []})
        filters = self.checked(BoardSerializer, data=request.query_params)
        found = list(filtered(self.deals(), filters, self.today).filter(stage__kind=StageKind.OPEN))
        rows, columns = DealRows(found, self.money, self.today), defaultdict(list)
        for deal in found:
            columns[deal.stage_id].append(deal)
        return Response(
            {
                "can_create": True,
                "columns": [
                    self.column(stage, columns[stage.id], rows, filters.get("limit", COLUMN_LENGTH))
                    for stage in deals.open_stages_of(self.workspace)
                ],
            }
        )

    def column(self, stage, found, rows, limit):
        def urgency(deal):
            step = rows.next_steps[deal.id]
            return (step is None, *(step_order(step) if step else (deal.created_at,)))

        found.sort(key=urgency)
        return {
            "stage_id": str(stage.id),
            "count": len(found),
            "totals": column_totals([rows.values[deal.id] for deal in found], self.workspace.currency),
            "deals": [rows.row(deal) for deal in found[:limit]],
        }


class DealEndpoint(DealBaseView):
    @allow_permission(TEAM, level="WORKSPACE")
    def get(self, request, slug, deal_id):
        return self.detail(deal_id)

    @allow_permission(TEAM, level="WORKSPACE")
    def patch(self, request, slug, deal_id):
        with transaction.atomic():
            # First whether they may, so an error in a field doesn't say that the deal exists
            deal = self.deal_to_change(deal_id)
            data = self.checked(DealSerializer, partial=True)
            deals.change_deal(deal, by=request.user, money=self.money, data=data)
        return self.detail(deal_id)

    @allow_permission(TEAM, level="WORKSPACE")
    def delete(self, request, slug, deal_id):
        with transaction.atomic():
            deals.delete_deal(self.deal_to_change(deal_id), by=request.user)
        return Response(status=status.HTTP_204_NO_CONTENT)


class DealMoveEndpoint(DealBaseView):
    @allow_permission(TEAM, level="WORKSPACE")
    def post(self, request, slug, deal_id):
        with transaction.atomic():
            deal = self.deal_to_change(deal_id)
            deals.move_deal(deal, self.checked(MoveSerializer)["stage_id"], by=request.user)
        return self.detail(deal_id)


class DealPeopleEndpoint(DealBaseView):
    @allow_permission(TEAM, level="WORKSPACE")
    def put(self, request, slug, deal_id):
        with transaction.atomic():
            deal = self.deal_to_change(deal_id)
            deals.set_people(deal, by=request.user, **self.checked(PeopleSerializer))
        return self.detail(deal_id)


class DealKindEndpoint(DealBaseView):
    @allow_permission(TEAM, level="WORKSPACE")
    def put(self, request, slug, deal_id):
        with transaction.atomic():
            deal = self.deal_to_change(deal_id)
            deals.set_kind(deal, by=request.user, **self.checked(KindSerializer))
        return self.detail(deal_id)
