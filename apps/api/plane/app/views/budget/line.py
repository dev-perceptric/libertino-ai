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

# Module imports
from plane.app.permissions import allow_permission
from plane.app.views.budget.base import TEAM, ConflictError, amount_text, check_price, refuse
from plane.app.views.budget.detail import BudgetDetailView
from plane.db.models import (
    Billing,
    BudgetKind,
    BudgetSection,
    ExtraHours,
    KindOfWork,
    PeriodState,
    PriceUnit,
    Service,
    ServicePeriod,
    TimeEntry,
    UnusedHours,
    WhenUsedUp,
)
from plane.utils.budget import ZERO, LineSums, live_time, taken_of, usual_price
from plane.utils.budget_history import (
    line_facts,
    month_changed,
    record_deleted_line,
    record_line,
    record_moved_lines,
    record_new_lines,
    record_section,
    section_facts,
    term_facts,
)
from plane.utils.budget_limits import budget_changed
from plane.utils.budget_lines import forget_line
from plane.utils.budget_periods import TERMS, change_terms, planned_change, retainer_periods, start_line, stop_line
from plane.utils.client_portal import person_name
from plane.utils.invoice_locks import check_can_bill_otherwise, check_can_delete_line

MAX_LINES = 200
HAS_EXPENSES = "This line has expenses on it. Move them first."
MAX_PLANNED_MINUTES = 60 * 100_000
TYPED = (
    *("name", "text", "billing", "has_ceiling", "quantity", "unit", "price", "discount", "planned_minutes"),
    *("when_used_up", "unused", "unused_lasts", "extra"),
)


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
    when_used_up = serializers.ChoiceField(choices=WhenUsedUp.choices, required=False)
    # Only in a retainer
    unused = serializers.ChoiceField(choices=UnusedHours.choices, required=False)
    unused_lasts = serializers.IntegerField(min_value=1, max_value=3, allow_null=True, required=False)
    extra = serializers.ChoiceField(choices=ExtraHours.choices, required=False)


class AppliesFromSerializer(serializers.Serializer):
    # In a retainer: which month a change starts in
    applies_from = serializers.ChoiceField(choices=["next", "current"], default="next")


class ChangeLineSerializer(LineSerializer, AppliesFromSerializer):
    # The version this person was looking at
    version = serializers.IntegerField(required=False)
    # They saw what this does to hours that were worked already
    is_confirmed = serializers.BooleanField(required=False, default=False)


class NewLinesSerializer(AppliesFromSerializer):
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
    if budget.kind == BudgetKind.RETAINER:
        line.has_ceiling = False
        fill_rules(line, budget)
    else:
        line.unused, line.unused_lasts, line.extra = UnusedHours.END, None, ExtraHours.GIVEN_AWAY


def fill_rules(line, budget):
    """What a retainer asks of a line, and what happens with hours that are left or over."""
    if line.billing in (Billing.HOURS, Billing.NOT_BILLED) and line.quantity is None:
        refuse(f"Say how many hours a {budget.every} this is.", field="quantity")
    if line.billing != Billing.HOURS:
        # A fixed line is a fee, such as hosting
        line.unused, line.extra = UnusedHours.END, ExtraHours.GIVEN_AWAY
    if line.unused != UnusedHours.ROLL_OVER_FOR:
        line.unused_lasts = None
    elif line.unused_lasts is None:
        refuse(f"Say how many {budget.every}s unused hours last: 1, 2 or 3.", field="unused_lasts")


def add_lines(budget, rows):
    """New lines go below the ones that are there. Work in hours starts with the client's hourly rate.

    In a retainer they still have to go in its months: ``arrange_periods`` for a new one, else ``start_line``.
    """
    lines = []
    last = budget.services.aggregate(last=Max("sort_order"))["last"] or 0
    for position, data in enumerate(rows, start=last + 1):
        line = Service(budget=budget, sort_order=position)
        if "price" not in data and data.get("billing", Billing.HOURS) == Billing.HOURS:
            data = {**data, "price": usual_price(budget, data.get("unit", PriceUnit.HOUR))}
        fill_line(line, budget, data)
        line.save()
        lines.append(line)
    return lines


def earlier_months(line, today):
    """What this line keeps for the months that are over."""
    months = ServicePeriod.objects.filter(service=line, period__ends_on__lt=today, period__deleted_at__isnull=True)
    return months.exclude(period__state=PeriodState.SKIPPED)


class BudgetLinesEndpoint(BudgetDetailView):
    @allow_permission(TEAM, level="WORKSPACE")
    def post(self, request, slug, budget_id):
        """Add one line, or all the rows someone pasted."""
        serializer = NewLinesSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        with transaction.atomic():
            budget = self.budget_to_change(budget_id, for_update=True)
            lines, applies_from = serializer.validated_data["lines"], serializer.validated_data["applies_from"]
            today = self.day_there(budget)
            lines = add_lines(budget, lines)
            if budget.kind == BudgetKind.RETAINER:
                for line in lines:
                    start_line(line, applies_from, today)
            record_new_lines(budget, lines, actor=request.user, month=month_changed(lines[0], applies_from, today))
            budget_changed(budget.id)
        return self.detail(budget_id, status.HTTP_201_CREATED)


class BudgetLineEndpoint(BudgetDetailView):
    @allow_permission(TEAM, level="WORKSPACE")
    def patch(self, request, slug, budget_id, line_id):
        serializer = ChangeLineSerializer(data=request.data, partial=True)
        serializer.is_valid(raise_exception=True)
        if "version" not in serializer.validated_data:
            refuse("Say which version of the line you changed.", field="version")
        with transaction.atomic():
            budget = self.budget_to_change(budget_id, for_update=True)
            self.change(budget, line_id, serializer.validated_data)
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
        if data.get("billing", line.billing) != line.billing and line.expenses.exists():
            refuse(HAS_EXPENSES, field="billing")
        before = line_facts(line)
        if any(data.get(name, getattr(line, name)) != getattr(line, name) for name in ("billing", "unit")):
            check_can_bill_otherwise(line)
        if budget.kind == BudgetKind.RETAINER:
            today = self.day_there(budget)
            # A change that waits for next month is on the line already. In this month's history, this month counts
            now = planned_change(line, today) if data.get("applies_from") == "current" else {}
            changed = self.change_month(budget, line, data)
            before |= term_facts({name: value for name, value in now.items() if name in changed})
        else:
            self.change_one_off(budget, line, data)
        month = month_changed(line, data.get("applies_from", "next"), self.day_there(budget))
        record_line(line, before, actor=self.request.user, month=month)
        budget_changed(budget.id)

    def change_one_off(self, budget, line, data):
        time = list(live_time().filter(service=line).values_list("minutes", "billable_minutes"))
        worked, billed = sum(minutes for minutes, _ in time), sum(minutes for _, minutes in time)
        taken = taken_of([line.id])[line.id]
        before = LineSums(line, worked, billed, self.today, taken=taken)
        fill_line(line, budget, data)
        after = LineSums(line, worked, billed, self.today, taken=taken)
        # What the client pays for these hours. When that stays the same, what they use up can still change
        amount = "earned" if before.earned != after.earned else "used"
        old, new = getattr(before, amount), getattr(after, amount)
        if time and old != new:
            error = "This changes what hours that were worked already come to."
            self.ask_about_price(budget, old, new, after.used_minutes, data, error)
        line.version += 1
        line.save()

    def change_month(self, budget, line, data):
        """New terms start with the next month, or with this one when someone says so. Earlier ones keep theirs.

        Answers which terms changed.
        """
        today = self.day_there(budget)
        old = {name: getattr(line, name) for name in ("billing", "unit", *TERMS)}
        was_closed = line.closed_at is not None
        before = self.month_of(budget, line, today)
        fill_line(line, budget, data)
        if (line.billing, line.unit) != (old["billing"], old["unit"]):
            if line.time_entries.exists():
                refuse("This line has time on it. Close it, and add a new line instead.")
            # These two aren't kept per month, so they would change what earlier ones came to
            if earlier_months(line, today).exists():
                refuse(
                    f"This line is part of earlier {budget.every}s. Close it, and add a new line instead.",
                )
        applies_from = data.get("applies_from", "next")
        line.version += 1
        line.save()
        # A price that's left out follows the client, and what they pay may have changed since. Only typing counts
        changed = {name for name in TERMS if getattr(line, name) != old[name]}
        if applies_from == "current":
            # What was saved for next month is brought forward by typing it again
            changed |= set(TERMS) & set(data)
            changed |= {"unused_lasts"} if "unused" in changed else set()
        change_terms(line, applies_from, today, changed)
        if line.closed_at and not was_closed:
            stop_line(line, today)
        elif was_closed and not line.closed_at:
            start_line(line, applies_from, today)
        after = self.month_of(budget, line, today)
        # A line that's back in this month brings its fee
        total = before.total if before else ZERO
        if after and (before or was_closed) and total != after.total:
            error = f"This changes the fee of this {budget.every}."
            self.ask_about_price(budget, total, after.total, after.used_minutes, data, error)
        return changed

    @staticmethod
    def month_of(budget, line, today):
        """The sums of this line in the month of today, if it's in it."""
        for month in retainer_periods([budget], today)[budget.id]:
            if month.period.starts_on <= today <= month.period.ends_on:
                return next((sums for sums in month.lines if sums.line.id == line.id), None)
        return None

    @staticmethod
    def ask_about_price(budget, before, after, minutes, data, error):
        """Undoes the change by raising, unless they said yes already."""
        if not data.get("is_confirmed"):
            raise ConflictError(
                code="price_change",
                error=error,
                minutes=minutes,
                before=amount_text(before, budget.currency),
                after=amount_text(after, budget.currency),
            )

    @allow_permission(TEAM, level="WORKSPACE")
    def delete(self, request, slug, budget_id, line_id):
        with transaction.atomic():
            budget = self.budget_to_change(budget_id, for_update=True)
            line = Service.objects.select_for_update().get(pk=line_id, budget=budget)
            check_can_delete_line(line)
            if TimeEntry.objects.filter(service=line).exists():
                refuse("This line has time on it. Close it instead, so nobody adds more.")
            if line.expenses.exists():
                refuse(HAS_EXPENSES)
            if earlier_months(line, self.day_there(budget)).exists():
                refuse(
                    f"This line is part of earlier {budget.every}s. Close it instead: it takes no more time, "
                    f"and its fee stops after this {budget.every}."
                )
            ServicePeriod.objects.filter(service=line, period__deleted_at__isnull=True).delete()
            forget_line(line.work_items.all())
            line.budget = budget
            record_deleted_line(line, actor=request.user)
            budget_changed(budget.id)
            line.delete()
        return self.detail(budget_id)


class BudgetSectionsEndpoint(BudgetDetailView):
    @allow_permission(TEAM, level="WORKSPACE")
    def post(self, request, slug, budget_id):
        serializer = SectionSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        with transaction.atomic():
            budget = self.budget_to_change(budget_id, for_update=True)
            last = budget.sections.aggregate(last=Max("sort_order"))["last"] or 0
            section = BudgetSection.objects.create(budget=budget, sort_order=last + 1, **serializer.validated_data)
            record_section(budget, None, section_facts(section), actor=request.user)
        return self.detail(budget_id, status.HTTP_201_CREATED)


class BudgetSectionEndpoint(BudgetDetailView):
    @allow_permission(TEAM, level="WORKSPACE")
    def patch(self, request, slug, budget_id, section_id):
        serializer = SectionSerializer(data=request.data, partial=True)
        serializer.is_valid(raise_exception=True)
        with transaction.atomic():
            budget = self.budget_to_change(budget_id, for_update=True)
            section = budget.sections.get(pk=section_id)
            before = section_facts(section)
            for field, value in serializer.validated_data.items():
                setattr(section, field, value)
            section.save()
            record_section(budget, before, section_facts(section), actor=request.user)
        return self.detail(budget_id)

    @allow_permission(TEAM, level="WORKSPACE")
    def delete(self, request, slug, budget_id, section_id):
        """Its lines stay, without a heading."""
        with transaction.atomic():
            budget = self.budget_to_change(budget_id, for_update=True)
            section = budget.sections.get(pk=section_id)
            section.services.update(section=None)
            record_section(budget, section_facts(section), None, actor=request.user)
            section.delete()
        return self.detail(budget_id)


class BudgetOrderEndpoint(BudgetDetailView):
    @allow_permission(TEAM, level="WORKSPACE")
    def post(self, request, slug, budget_id):
        """The order after dragging. Rows someone else added in the meantime end up at the bottom."""
        serializer = OrderSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        section_ids, rows = serializer.validated_data["sections"], serializer.validated_data["lines"]
        section_places = {section_id: place for place, section_id in enumerate(section_ids)}
        line_places = {row["id"]: (place, row["section_id"]) for place, row in enumerate(rows)}
        with transaction.atomic():
            budget = self.budget_to_change(budget_id, for_update=True)
            sections = list(budget.sections.select_for_update())
            for section in sections:
                section.sort_order = section_places.get(section.id, len(section_places) + section.sort_order)
            BudgetSection.objects.bulk_update(sections, ["sort_order"])
            known = {section.id: section for section in sections}
            moved = []
            lines = list(budget.services.select_for_update())
            for line in lines:
                place, section_id = line_places.get(line.id, (len(line_places) + line.sort_order, line.section_id))
                line.sort_order = place
                section_id = section_id if section_id in known else None
                if section_id != line.section_id:
                    moved.append((line, known.get(line.section_id), known.get(section_id)))
                line.section_id = section_id
            Service.objects.bulk_update(lines, ["sort_order", "section_id"])
            record_moved_lines(budget, moved, actor=request.user)
        return self.detail(budget_id)
