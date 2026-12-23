# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""The lines of a budget and their sections."""

# Django imports
from django.db import transaction
from django.db.models import Max
from django.utils import timezone

# Third party imports
from rest_framework import serializers, status
from rest_framework.response import Response

# Module imports
from plane.app.permissions import allow_permission
from plane.app.views.budget.base import TEAM, amount_text, check_price, refuse
from plane.app.views.budget.detail import BudgetDetailView
from plane.db.models import Billing, BudgetSection, KindOfWork, PriceUnit, Service, TimeEntry
from plane.utils.budget import LineSums, live_time, usual_price
from plane.utils.client_portal import person_name

MAX_LINES = 200
MAX_PLANNED_MINUTES = 60 * 100_000
TYPED = ("name", "text", "billing", "has_ceiling", "quantity", "unit", "price", "discount", "planned_minutes")


class LineSerializer(serializers.Serializer):
    name = serializers.CharField(max_length=200)
    text = serializers.CharField(max_length=2000, allow_blank=True, required=False)
    section_id = serializers.UUIDField(allow_null=True, required=False)
    kind_id = serializers.UUIDField(allow_null=True, required=False)
    billing = serializers.ChoiceField(choices=Billing.choices, required=False)
    has_ceiling = serializers.BooleanField(required=False)
    quantity = serializers.DecimalField(max_digits=10, decimal_places=2, min_value=0, allow_null=True, required=False)
    unit = serializers.ChoiceField(choices=PriceUnit.choices, required=False)
    price = serializers.DecimalField(max_digits=14, decimal_places=2, min_value=0, allow_null=True, required=False)
    discount = serializers.DecimalField(max_digits=5, decimal_places=2, min_value=0, max_value=100, required=False)
    planned_minutes = serializers.IntegerField(
        min_value=0, max_value=MAX_PLANNED_MINUTES, allow_null=True, required=False
    )
    is_closed = serializers.BooleanField(required=False)


class ChangeLineSerializer(LineSerializer):
    # The version this person was looking at
    version = serializers.IntegerField(required=False)
    # They saw what this does to hours that were worked already
    is_confirmed = serializers.BooleanField(required=False, default=False)


class NewLinesSerializer(serializers.Serializer):
    lines = LineSerializer(many=True, min_length=1, max_length=MAX_LINES)


class SectionSerializer(serializers.Serializer):
    name = serializers.CharField(max_length=120)
    text = serializers.CharField(max_length=2000, allow_blank=True, required=False)


class LinePlaceSerializer(serializers.Serializer):
    id = serializers.UUIDField()
    section_id = serializers.UUIDField(allow_null=True)


class OrderSerializer(serializers.Serializer):
    sections = serializers.ListField(child=serializers.UUIDField(), max_length=MAX_LINES)
    lines = LinePlaceSerializer(many=True, max_length=1000)


def fill_line(line, budget, data):
    """Put what someone typed into a line. What doesn't fit the way it's billed is left out."""
    for field in TYPED:
        setattr(line, field, data.get(field, getattr(line, field)))
    if "section_id" in data:
        if data["section_id"] and not budget.sections.filter(pk=data["section_id"]).exists():
            refuse("Pick a section of this budget.", field="section_id")
        line.section_id = data["section_id"]
    if "kind_id" in data and data["kind_id"] != line.kind_id:
        kinds = KindOfWork.objects.filter(workspace_id=budget.workspace_id, archived_at__isnull=True)
        if data["kind_id"] and not kinds.filter(pk=data["kind_id"]).exists():
            refuse("Pick a kind of work from the list.", field="kind_id")
        line.kind_id = data["kind_id"]
    if "is_closed" in data and data["is_closed"] != (line.closed_at is not None):
        line.closed_at = timezone.now() if data["is_closed"] else None
    if line._state.adding and "unit" not in data and line.billing in (Billing.FIXED, Billing.COST):
        # One price. As an hour it would plan 60 minutes
        line.unit = PriceUnit.PIECE

    if line.billing in (Billing.HOURS, Billing.NOT_BILLED) and line.unit == PriceUnit.PIECE:
        refuse("This work is counted in hours or days.", field="unit")
    if line.billing == Billing.COST and line.unit != PriceUnit.PIECE:
        refuse("Costs are counted in pieces.", field="unit")
    if line.billing in (Billing.FIXED, Billing.COST) and line.quantity is None:
        line.quantity = 1
    if line.billing != Billing.HOURS or line.quantity is None:
        line.has_ceiling = False
    if line.unit != PriceUnit.PIECE:
        # Follows the quantity
        line.planned_minutes = None
    check_price(line.price, budget.currency)


def add_lines(budget, rows):
    """New lines go below the ones that are there. Work in hours starts with the client's hourly rate."""
    last = budget.services.aggregate(last=Max("sort_order"))["last"] or 0
    for position, data in enumerate(rows, start=last + 1):
        line = Service(budget=budget, sort_order=position)
        if "price" not in data and data.get("billing", Billing.HOURS) == Billing.HOURS:
            data = {**data, "price": usual_price(budget, data.get("unit", PriceUnit.HOUR))}
        fill_line(line, budget, data)
        line.save()


class ConflictError(Exception):
    """Someone has to look before this can be saved."""

    def __init__(self, **payload):
        super().__init__(payload["error"])
        self.payload = payload


class BudgetLinesEndpoint(BudgetDetailView):
    @allow_permission(TEAM, level="WORKSPACE")
    def post(self, request, slug, budget_id):
        """Add one line, or all the rows someone pasted."""
        budget = self.budget_to_change(budget_id)
        serializer = NewLinesSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        with transaction.atomic():
            add_lines(budget, serializer.validated_data["lines"])
        return self.detail(budget_id, status.HTTP_201_CREATED)


class BudgetLineEndpoint(BudgetDetailView):
    @allow_permission(TEAM, level="WORKSPACE")
    def patch(self, request, slug, budget_id, line_id):
        budget = self.budget_to_change(budget_id)
        serializer = ChangeLineSerializer(data=request.data, partial=True)
        serializer.is_valid(raise_exception=True)
        if "version" not in serializer.validated_data:
            refuse("Say which version of the line you changed.", field="version")
        try:
            with transaction.atomic():
                self.change(budget, line_id, serializer.validated_data)
        except ConflictError as conflict:
            return Response(conflict.payload, status=status.HTTP_409_CONFLICT)
        return self.detail(budget_id)

    def change(self, budget, line_id, data):
        # Two people who save at the same moment take turns
        line = Service.objects.select_for_update().get(pk=line_id, budget=budget)
        line.budget = budget
        if data["version"] != line.version:
            raise ConflictError(
                code="changed",
                error="Someone else changed this line. Look at it before you save.",
                changed_by=person_name(line.updated_by or line.created_by),
                budget=self.detail_data(budget.id),
            )
        time = list(live_time().filter(service=line).values_list("minutes", "billable_minutes"))
        worked, billed = sum(minutes for minutes, _ in time), sum(minutes for _, minutes in time)
        before = LineSums(line, worked, billed, self.today)
        fill_line(line, budget, data)
        after = LineSums(line, worked, billed, self.today)
        # What the client pays for these hours. When that stays the same, what they use up can still change
        amount = "earned" if before.earned != after.earned else "used"
        old, new = getattr(before, amount), getattr(after, amount)
        if time and old != new and not data.get("is_confirmed"):
            raise ConflictError(
                code="price_change",
                error="This changes what hours that were worked already come to.",
                minutes=after.used_minutes,
                before=amount_text(old, budget.currency),
                after=amount_text(new, budget.currency),
            )
        line.version += 1
        line.save()

    @allow_permission(TEAM, level="WORKSPACE")
    def delete(self, request, slug, budget_id, line_id):
        budget = self.budget_to_change(budget_id)
        with transaction.atomic():
            line = Service.objects.select_for_update().get(pk=line_id, budget=budget)
            if TimeEntry.objects.filter(service=line).exists():
                refuse("This line has time on it. Close it instead, so nobody adds more.")
            line.work_items.all().delete()
            line.delete()
        return self.detail(budget_id)


class BudgetSectionsEndpoint(BudgetDetailView):
    @allow_permission(TEAM, level="WORKSPACE")
    def post(self, request, slug, budget_id):
        budget = self.budget_to_change(budget_id)
        serializer = SectionSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        last = budget.sections.aggregate(last=Max("sort_order"))["last"] or 0
        BudgetSection.objects.create(budget=budget, sort_order=last + 1, **serializer.validated_data)
        return self.detail(budget_id, status.HTTP_201_CREATED)


class BudgetSectionEndpoint(BudgetDetailView):
    @allow_permission(TEAM, level="WORKSPACE")
    def patch(self, request, slug, budget_id, section_id):
        section = self.budget_to_change(budget_id).sections.get(pk=section_id)
        serializer = SectionSerializer(data=request.data, partial=True)
        serializer.is_valid(raise_exception=True)
        for field, value in serializer.validated_data.items():
            setattr(section, field, value)
        section.save()
        return self.detail(budget_id)

    @allow_permission(TEAM, level="WORKSPACE")
    def delete(self, request, slug, budget_id, section_id):
        """Its lines stay, without a heading."""
        section = self.budget_to_change(budget_id).sections.get(pk=section_id)
        with transaction.atomic():
            section.services.update(section=None)
            section.delete()
        return self.detail(budget_id)


class BudgetOrderEndpoint(BudgetDetailView):
    @allow_permission(TEAM, level="WORKSPACE")
    def post(self, request, slug, budget_id):
        """The order after dragging. Rows someone else added in the meantime end up at the bottom."""
        budget = self.budget_to_change(budget_id)
        serializer = OrderSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        section_ids, rows = serializer.validated_data["sections"], serializer.validated_data["lines"]
        section_places = {section_id: place for place, section_id in enumerate(section_ids)}
        line_places = {row["id"]: (place, row["section_id"]) for place, row in enumerate(rows)}
        with transaction.atomic():
            sections = list(budget.sections.select_for_update())
            for section in sections:
                section.sort_order = section_places.get(section.id, len(section_places) + section.sort_order)
            BudgetSection.objects.bulk_update(sections, ["sort_order"])
            known = {section.id for section in sections}
            lines = list(budget.services.select_for_update())
            for line in lines:
                place, section_id = line_places.get(line.id, (len(line_places) + line.sort_order, line.section_id))
                line.sort_order = place
                line.section_id = section_id if section_id in known else None
            Service.objects.bulk_update(lines, ["sort_order", "section_id"])
        return self.detail(budget_id)
