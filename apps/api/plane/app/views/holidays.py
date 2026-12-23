# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Holiday calendars: a country, a region where it matters, and the days people changed by hand."""

# Python imports
from collections import Counter

# Django imports
from django.db import transaction

# Third party imports
from rest_framework import serializers, status
from rest_framework.response import Response

# Module imports
from plane.app.permissions import ROLE, allow_permission
from plane.app.views.base import BaseAPIView
from plane.db.models import Holiday, HolidayCalendar, WorkingHours, WorkingHoursState, Workspace, WorkspaceMember
from plane.utils.api import body, first_error, refuse
from plane.utils.approvals import today_of
from plane.utils.public_holidays import carry_on, change_country, countries, fill, region_name, regions
from plane.utils.time_tracking import is_workspace_admin
from plane.utils.working_time import WorkCalendar

COUNTRY = {key: "Pick a country from the list." for key in ("required", "null", "blank", "invalid", "max_length")}
REGION = {key: "Pick a region from the list." for key in ("invalid", "max_length")}
NAME = {key: "Give the calendar a name." for key in ("required", "null", "blank", "invalid")}
DAY = {key: "Pick a day." for key in ("required", "null", "invalid", "datetime")}
DAY_NAME = {key: "Give the day a name." for key in ("required", "null", "blank", "invalid")}
OTHER_DEFAULT_FIRST = "Make another calendar the default first."


def team_ids(slug):
    """Everyone with working hours."""
    return list(
        WorkspaceMember.objects.filter(
            workspace__slug=slug,
            role__gte=ROLE.MEMBER.value,
            is_active=True,
            member__is_active=True,
            member__is_bot=False,
        ).values_list("member_id", flat=True)
    )


def day_data(day):
    return {
        "id": str(day.id),
        "date": day.date,
        "name": day.name,
        "is_half_day": day.is_half_day,
        "is_from_country": day.is_from_country,
        "is_removed": day.is_removed,
    }


def calendar_data(calendar, days, **extra):
    return {
        "id": str(calendar.id),
        "name": calendar.name,
        "country": calendar.country,
        "region": calendar.region,
        "region_name": region_name(calendar.country, calendar.region),
        "is_default": calendar.is_default,
        **extra,
        "days": [day_data(day) for day in days],
    }


class CalendarSerializer(serializers.Serializer):
    name = serializers.CharField(max_length=255, error_messages=NAME)
    country = serializers.CharField(max_length=2, error_messages=COUNTRY)
    region = serializers.CharField(max_length=20, allow_blank=True, allow_null=True, default="", error_messages=REGION)
    is_default = serializers.BooleanField(required=False)

    def validate(self, data):
        if "country" not in data and "region" not in data:
            return data
        country = data.get("country", getattr(self.instance, "country", ""))
        # The old region belongs to the old country
        region = data.get("region") or ""
        if country not in countries():
            raise serializers.ValidationError(COUNTRY["invalid"])
        if region and region not in [row["code"] for row in regions(country, self.context["today"].year)]:
            raise serializers.ValidationError(REGION["invalid"])
        return {**data, "country": country, "region": region}


class HolidaySerializer(serializers.Serializer):
    date = serializers.DateField(error_messages=DAY)
    name = serializers.CharField(max_length=255, error_messages=DAY_NAME)
    is_half_day = serializers.BooleanField(default=False)

    def validate_date(self, value):
        if value.year - self.context["today"].year not in (0, 1):
            raise serializers.ValidationError("Pick a day in this year or the next.")
        return value


class HolidayChangeSerializer(serializers.Serializer):
    name = serializers.CharField(max_length=255, required=False, error_messages=DAY_NAME)
    is_half_day = serializers.BooleanField(required=False)
    is_removed = serializers.BooleanField(required=False)


class CalendarsBaseView(BaseAPIView):
    @property
    def today(self):
        return today_of(self.request.user)

    def locked_workspace(self, slug):
        """One change to a workspace's calendars at a time, so there's always exactly one default."""
        return Workspace.objects.select_for_update(no_key=True).get(slug=slug)

    def calendars(self, slug, **filters):
        return HolidayCalendar.objects.filter(workspace__slug=slug, **filters)

    def locked_calendar(self, slug, pk):
        """One change to its days at a time, the daily task that adds a year included."""
        return self.calendars(slug, pk=pk).select_for_update(no_key=True).first()

    def days(self, calendars, **filters):
        """This year's and next year's, for each calendar."""
        year, days = self.today.year, {calendar.id: [] for calendar in calendars}
        rows = Holiday.objects.filter(calendar__in=days, date__year__gte=year, date__year__lte=year + 1, **filters)
        for day in rows.order_by("date"):
            days[day.calendar_id].append(day)
        return days

    def people(self, slug):
        """How many follow each calendar today."""
        workspace, team, today = Workspace.objects.get(slug=slug), team_ids(slug), self.today
        hours = WorkCalendar(workspace, team, today, today, absences=False)
        return Counter(hours.calendar_id(user_id, today) for user_id in team)

    def answer(self, slug, calendar, status_code=status.HTTP_200_OK):
        data = calendar_data(calendar, self.days([calendar])[calendar.id], people=self.people(slug)[calendar.id])
        return Response(data, status=status_code)

    @staticmethod
    def not_found():
        return refuse("This calendar isn't there anymore.", status.HTTP_404_NOT_FOUND)


class HolidayCalendarsEndpoint(CalendarsBaseView):
    @allow_permission([ROLE.ADMIN, ROLE.MEMBER], level="WORKSPACE")
    def get(self, request, slug):
        if not is_workspace_admin(request.user, slug):
            workspace, today = Workspace.objects.get(slug=slug), self.today
            followed = WorkCalendar(workspace, [request.user.id], today, today, absences=False)
            followed = followed.calendar_id(request.user.id, today)
            rows = list(self.calendars(slug, pk=followed))
            days = self.days(rows, is_removed=False)
            return Response({"can_edit": False, "calendars": [calendar_data(row, days[row.id]) for row in rows]})
        rows = list(self.calendars(slug).order_by("-is_default", "name", "id"))
        days, people = self.days(rows), self.people(slug) if rows else {}
        return Response(
            {
                "can_edit": True,
                "calendars": [calendar_data(row, days[row.id], people=people[row.id]) for row in rows],
            }
        )

    @allow_permission([ROLE.ADMIN], level="WORKSPACE")
    def post(self, request, slug):
        today = self.today
        serializer = CalendarSerializer(data=body(request), context={"today": today})
        if not serializer.is_valid():
            return refuse(first_error(serializer))
        data = serializer.validated_data
        with transaction.atomic():
            workspace = self.locked_workspace(slug)
            calendar = HolidayCalendar.objects.create(
                workspace=workspace,
                name=data["name"],
                country=data["country"],
                region=data["region"],
                is_default=not self.calendars(slug, is_default=True).exists(),
            )
            for year in (today.year, today.year + 1):
                fill(calendar, year)
        return self.answer(slug, calendar, status.HTTP_201_CREATED)


class HolidayCountriesEndpoint(CalendarsBaseView):
    @allow_permission([ROLE.ADMIN], level="WORKSPACE")
    def get(self, request, slug):
        country = request.query_params.get("country", "")
        return Response({"countries": countries(), "regions": regions(country, self.today.year)})


class HolidayCalendarEndpoint(CalendarsBaseView):
    @allow_permission([ROLE.ADMIN], level="WORKSPACE")
    def patch(self, request, slug, pk):
        today = self.today
        with transaction.atomic():
            self.locked_workspace(slug)
            calendar = self.calendars(slug, pk=pk).first()
            if calendar is None:
                return self.not_found()
            serializer = CalendarSerializer(calendar, data=body(request), partial=True, context={"today": today})
            if not serializer.is_valid():
                return refuse(first_error(serializer))
            data = serializer.validated_data
            if data.get("is_default") is False and calendar.is_default:
                return refuse(OTHER_DEFAULT_FIRST)
            if data.get("is_default") and not calendar.is_default:
                self.calendars(slug, is_default=True).update(is_default=False)
                calendar.is_default = True
            calendar.name = data.get("name", calendar.name)
            calendar.save()
            country = (data.get("country"), data.get("region"))
            if "country" in data and country != (calendar.country, calendar.region):
                change_country(calendar, *country, today)
        return self.answer(slug, calendar)

    @allow_permission([ROLE.ADMIN], level="WORKSPACE")
    def delete(self, request, slug, pk):
        with transaction.atomic():
            workspace = self.locked_workspace(slug)
            calendar = self.calendars(slug, pk=pk).first()
            if calendar is None:
                return self.not_found()
            if calendar.is_default and self.calendars(slug).exclude(pk=pk).exists():
                return refuse(OTHER_DEFAULT_FIRST)
            count = len(self.followers(workspace, calendar))
            if count:
                who = "1 person follows" if count == 1 else f"{count} people follow"
                return refuse(f"{who} this calendar. Give them another one first.")
            if WorkingHours.objects.filter(calendar=calendar, state=WorkingHoursState.CONFIRMED).exists():
                return refuse(
                    "People followed this calendar before, and their earlier weeks still need its days. "
                    "You can rename it."
                )
            calendar.delete()
        return Response(status=status.HTTP_204_NO_CONTENT)

    def followers(self, workspace, calendar):
        """People for whom this calendar was picked, today or from a later day on."""
        team, today = team_ids(workspace.slug), self.today
        hours = WorkCalendar(workspace, team, today, today, absences=False)
        rows = {user_id: hours.calendar_row(user_id, today) for user_id in team}
        people = {user_id for user_id, row in rows.items() if row and row.calendar_id == calendar.id}
        later = WorkingHours.objects.filter(
            workspace=workspace, calendar=calendar, state=WorkingHoursState.CONFIRMED, starts_on__gt=today
        ).values_list("user_id", flat=True)
        for user_id in later:
            people |= {user_id} & set(team) if user_id else set(team)
        return people


class HolidaysEndpoint(CalendarsBaseView):
    @allow_permission([ROLE.ADMIN], level="WORKSPACE")
    @transaction.atomic
    def post(self, request, slug, pk):
        """Add a day, or bring back one that was removed."""
        calendar = self.locked_calendar(slug, pk)
        if calendar is None:
            return self.not_found()
        serializer = HolidaySerializer(data=body(request), context={"today": self.today})
        if not serializer.is_valid():
            return refuse(first_error(serializer))
        data = serializer.validated_data
        day, is_new = Holiday.objects.get_or_create(
            calendar=calendar, date=data["date"], defaults={"workspace_id": calendar.workspace_id, **data}
        )
        if not is_new:
            if not day.is_removed:
                return refuse(f"{day.name} is on that day already.", status.HTTP_409_CONFLICT)
            day.name, day.is_half_day, day.is_removed = data["name"], data["is_half_day"], False
            day.save()
            carry_on(day)
        return Response(day_data(day), status=status.HTTP_201_CREATED)


class HolidayEndpoint(CalendarsBaseView):
    def find(self, slug, pk, day_id):
        """The day, with its calendar locked, so two changes at the same moment both stay."""
        calendar = self.locked_calendar(slug, pk)
        return Holiday.objects.filter(calendar=calendar, pk=day_id).first() if calendar else None

    @staticmethod
    def day_not_found():
        return refuse("This day isn't there anymore.", status.HTTP_404_NOT_FOUND)

    @allow_permission([ROLE.ADMIN], level="WORKSPACE")
    @transaction.atomic
    def patch(self, request, slug, pk, day_id):
        day = self.find(slug, pk, day_id)
        if day is None:
            return self.day_not_found()
        serializer = HolidayChangeSerializer(data=body(request))
        if not serializer.is_valid():
            return refuse(first_error(serializer))
        data = serializer.validated_data
        for field, value in data.items():
            setattr(day, field, value)
        day.save()
        if "is_removed" in data or "is_half_day" in data:
            carry_on(day)
        return Response(day_data(day))

    @allow_permission([ROLE.ADMIN], level="WORKSPACE")
    @transaction.atomic
    def delete(self, request, slug, pk, day_id):
        """A day of the country is only marked, so it doesn't come back next year."""
        day = self.find(slug, pk, day_id)
        if day is None:
            return self.day_not_found()
        if day.is_from_country:
            day.is_removed = True
            day.save()
            carry_on(day)
        else:
            day.delete()
        return Response(status=status.HTTP_204_NO_CONTENT)
