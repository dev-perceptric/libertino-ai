# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""The kinds of time off, and when the year starts."""

# Django imports
from django.db import transaction
from django.db.models import Exists, OuterRef
from django.utils import timezone

# Third party imports
from rest_framework import serializers, status
from rest_framework.response import Response

# Module imports
from plane.app.permissions import ROLE, allow_permission
from plane.app.views.time_off.base import NumberField, TimeOffBaseView, for_all, number, year_data
from plane.db.models import TimeOff, TimeOffKind, TimeOffSettings, TimeOffType, TimeOffUnit
from plane.utils.activity import Change, record_activity
from plane.utils.api import body, first_error, refuse
from plane.utils.approvals import today_of
from plane.utils.time_off.count import on_or_after
from plane.utils.time_off.kinds import (
    COLORS,
    ICONS,
    change_kind,
    is_used,
    per_year_on,
    running_year,
    start_years_on,
)
from plane.utils.time_tracking import is_workspace_admin

NO_DAY = "Pick a day that every year has."


def kind_data(kind: TimeOffKind) -> dict:
    """What everyone may know about a kind they can ask for."""
    return {
        "id": str(kind.id),
        "preset": kind.preset,
        "name": kind.name,
        "color": kind.color,
        "icon": kind.icon,
        "type": kind.type,
        "unit": kind.unit,
    }


def kind_settings(kind: TimeOffKind, year, used: bool) -> dict:
    """A kind with its rules, for admins. ``year`` is the running one."""
    is_planned = bool(kind.next_from and kind.next_from > year.first_day)
    return {
        **kind_data(kind),
        "is_paid": kind.is_paid,
        "has_limit": kind.has_limit,
        "per_year": number(per_year_on(kind, year)),
        "next_per_year": number(kind.next_per_year) if is_planned else None,
        "next_from": kind.next_from if is_planned else None,
        "carry_limit": number(kind.carry_limit),
        "carry_until": kind.carry_until,
        "needs_approval": kind.needs_approval,
        "is_private": kind.is_private,
        "is_archived": kind.archived_at is not None,
        "is_used": used,
    }


class YearDayField(serializers.Field):
    """A month and day, such as 03-31."""

    default_error_messages = {**for_all(NO_DAY)}

    def __init__(self, *, may_be_empty=False, **kwargs):
        self.may_be_empty = may_be_empty
        super().__init__(**kwargs)

    def to_internal_value(self, data):
        if data == "" and self.may_be_empty:
            return data
        try:
            on_or_after(timezone.now().date(), data)
        except ValueError:
            self.fail("invalid")
        return data

    def to_representation(self, value):
        return value


def pick(options, text, **kwargs):
    return serializers.ChoiceField(choices=options, error_messages=for_all(text, "invalid_choice"), **kwargs)


class KindSerializer(serializers.Serializer):
    name = serializers.CharField(
        max_length=80,
        allow_blank=True,
        error_messages={**for_all("Give it a name."), "max_length": "Use up to 80 characters."},
    )
    color = pick(COLORS, "Pick a color from the list.")
    icon = pick(ICONS, "Pick an icon from the list.")
    type = pick(TimeOffType.values, "Say if they're away or working somewhere else.")
    unit = pick(TimeOffUnit.values, "Count it in days or in hours.")
    is_paid = serializers.BooleanField(required=False)
    has_limit = serializers.BooleanField(required=False)
    per_year = NumberField(required=False, allow_null=True)
    carry_limit = NumberField(required=False)
    carry_until = YearDayField(required=False, may_be_empty=True)
    needs_approval = serializers.BooleanField(required=False)
    is_private = serializers.BooleanField(required=False)
    is_archived = serializers.BooleanField(required=False)

    def validate(self, data):
        kind = self.instance or TimeOffKind()
        now = {field: data.get(field, getattr(kind, field)) for field in ("name", "type", "has_limit", "per_year")}
        # Only the four from the start have a name of their own in every language
        if not now["name"] and not kind.preset:
            raise serializers.ValidationError("Give it a name.")
        if now["type"] == TimeOffType.REMOTE:
            data["has_limit"] = False
        elif now["has_limit"] and now["per_year"] is None:
            raise serializers.ValidationError("Fill in how much everyone gets per year.")
        if "is_archived" in data:
            is_archived = data.pop("is_archived")
            data["archived_at"] = (kind.archived_at or timezone.now()) if is_archived else None
        return data


class TimeOffKindsEndpoint(TimeOffBaseView):
    @allow_permission([ROLE.ADMIN, ROLE.MEMBER], level="WORKSPACE")
    def get(self, request, slug):
        """The kinds to ask for. Admins get archived ones and the numbers too with ``?all=1``."""
        settings = self.time_off_settings
        rows = TimeOffKind.objects.filter(workspace=self.workspace)
        if not request.query_params.get("all"):
            return Response({"kinds": [kind_data(row) for row in rows.filter(archived_at=None)]})
        if not is_workspace_admin(request.user, slug):
            return self.for_admins()
        year = running_year(settings, request.user)
        rows = rows.annotate(used=Exists(TimeOff.all_objects.filter(kind=OuterRef("pk"))))
        return Response({"kinds": [kind_settings(row, year, row.used) for row in rows]})

    @allow_permission([ROLE.ADMIN], level="WORKSPACE")
    def post(self, request, slug):
        settings = self.time_off_settings
        serializer = KindSerializer(data=body(request))
        if not serializer.is_valid():
            return refuse(first_error(serializer))
        with transaction.atomic():
            last = TimeOffKind.objects.filter(workspace=self.workspace).order_by("-sort_order").first()
            kind = TimeOffKind.objects.create(
                workspace=self.workspace,
                sort_order=(last.sort_order if last else 0) + 1000,
                **serializer.validated_data,
            )
            record_activity(kind, "created", actor=request.user)
        data = kind_settings(kind, running_year(settings, request.user), used=False)
        return Response(data, status=status.HTTP_201_CREATED)


class TimeOffKindEndpoint(TimeOffBaseView):
    def find(self, pk):
        """The kind, locked, or None."""
        rows = TimeOffKind.objects.select_for_update(of=("self",)).select_related("workspace")
        return rows.filter(workspace=self.workspace, pk=pk).first()

    @allow_permission([ROLE.ADMIN], level="WORKSPACE")
    @transaction.atomic
    def patch(self, request, slug, pk):
        """Another ``per_year`` needs ``from``: ``this_year`` or ``next_year``."""
        settings = self.time_off_settings
        kind = self.find(pk)
        if kind is None:
            return self.no_kind()
        serializer = KindSerializer(kind, data=body(request), partial=True)
        if not serializer.is_valid():
            return refuse(first_error(serializer))
        data, used = serializer.validated_data, is_used(kind)
        if used and any(data.get(field, getattr(kind, field)) != getattr(kind, field) for field in ("unit", "type")):
            return refuse("People have used this kind already. Archive it and add a new one.")
        year, per_year_from = running_year(settings, request.user), body(request).get("from")
        had_limit, now = kind.has_limit, per_year_on(kind, year)
        if had_limit and data.get("per_year", now) != now and per_year_from not in ("this_year", "next_year"):
            return refuse("Say from when the new number counts.")
        # Nobody had days of this kind yet
        if not had_limit:
            per_year_from = "this_year"
        kind = change_kind(kind, data, per_year_from=per_year_from, actor=request.user)
        return Response(kind_settings(kind, year, used))

    @allow_permission([ROLE.ADMIN], level="WORKSPACE")
    @transaction.atomic
    def delete(self, request, slug, pk):
        kind = self.find(pk)
        if kind is None:
            return self.no_kind()
        if is_used(kind):
            return refuse("This kind is in use. Archive it, and earlier time off stays as it is.")
        record_activity(kind, "deleted", actor=request.user)
        kind.delete()
        return Response(status=status.HTTP_204_NO_CONTENT)


class SettingsSerializer(serializers.Serializer):
    year_starts = YearDayField(required=False)
    is_set_up = serializers.BooleanField(required=False)


class TimeOffSettingsEndpoint(TimeOffBaseView):
    @staticmethod
    def answer(settings: TimeOffSettings, user):
        return Response(
            {
                # The latest choice, also when it only counts from its next date
                "year_starts": settings.years[-1]["on"][5:],
                "is_set_up": settings.is_set_up,
                "year": year_data(running_year(settings, user)),
            }
        )

    @allow_permission([ROLE.ADMIN], level="WORKSPACE")
    def get(self, request, slug):
        return self.answer(self.time_off_settings, request.user)

    @allow_permission([ROLE.ADMIN], level="WORKSPACE")
    def patch(self, request, slug):
        serializer = SettingsSerializer(data=body(request))
        if not serializer.is_valid():
            return refuse(first_error(serializer))
        data = serializer.validated_data
        with transaction.atomic():
            row = TimeOffSettings.objects.select_for_update().get(pk=self.time_off_settings.pk)
            before, changes = row.years[-1]["on"][5:], []
            if "year_starts" in data and data["year_starts"] != before:
                start_years_on(row, data["year_starts"], today_of(request.user))
                changes.append(Change("year_starts", before, data["year_starts"]))
            row.is_set_up = data.get("is_set_up", row.is_set_up)
            row.save()
            record_activity(row, "updated", actor=request.user, changes=changes)
        return self.answer(row, request.user)
