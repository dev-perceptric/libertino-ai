# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Public holidays per country and region. They come from a library, so no outside service is asked."""

# Python imports
from datetime import date
from functools import lru_cache

# Third party imports
import holidays

# Django imports
from django.db import transaction

# Module imports
from plane.db.models import Holiday, HolidayCalendar


@lru_cache(maxsize=1)
def countries() -> list[str]:
    """The two-letter codes of all countries with days."""
    return sorted(code for code in holidays.list_supported_countries(include_aliases=False) if len(code) == 2)


def _region_names(country) -> dict[str, str]:
    known = getattr(holidays, country)
    names = {}
    for name, code in getattr(known, "subdivisions_aliases", {}).items():
        # The first name is the full one, short forms follow
        names.setdefault(code, name)
    return {code: names.get(code, code) for code in known.subdivisions}


@lru_cache(maxsize=256)
def _regions(country, year):
    names, whole = _region_names(country), days_of(country, "", year)
    if all(days_of(country, code, year) == whole for code in names):
        return ()
    return tuple(sorted(names.items(), key=lambda row: row[1]))


def regions(country: str, year: int) -> list[dict]:
    """The regions to choose from: none if all of them have the same days that year."""
    if country not in countries():
        return []
    return [{"code": code, "name": name} for code, name in _regions(country, year)]


def region_name(country: str, region: str) -> str:
    return _region_names(country).get(region, region) if region and country in countries() else region


def days_of(country: str, region: str, year: int) -> list[tuple[date, str]]:
    """The public holidays of a year by date, named in the language of the country."""
    found = holidays.country_holidays(country, subdiv=region or None, years=[year])
    return sorted((day, name[:255]) for day, name in found.items())


def _marks(country, region, days) -> dict[str, tuple[bool, bool]]:
    """Which days someone removed or made a half day, by the name the country gives them."""
    names = {}
    for year in {day.date.year for day in days}:
        names.update(days_of(country, region, year))
    return {names.get(day.date, day.name): (day.is_removed, day.is_half_day) for day in days}


def _add(calendar, year, marks):
    """Add the missing days of a year, removed or half where ``marks`` say so."""
    taken = set(Holiday.objects.filter(calendar=calendar, date__year=year).values_list("date", flat=True))
    rows = []
    for day, name in days_of(calendar.country, calendar.region, year):
        if day not in taken:
            is_removed, is_half_day = marks.get(name, (False, False))
            rows.append(
                Holiday(
                    calendar=calendar,
                    workspace_id=calendar.workspace_id,
                    date=day,
                    name=name,
                    is_from_country=True,
                    is_removed=is_removed,
                    is_half_day=is_half_day,
                )
            )
    Holiday.objects.bulk_create(rows, ignore_conflicts=True)


@transaction.atomic
def fill(calendar: HolidayCalendar, year: int) -> None:
    """Add what's missing in a year. A day someone removed or made a half day the year before stays that way."""
    earlier = Holiday.objects.filter(calendar=calendar, is_from_country=True, date__year__lt=year)
    latest = earlier.order_by("-date").values_list("date", flat=True).first()
    like = earlier.filter(date__year=latest.year) if latest else ()
    _add(calendar, year, _marks(calendar.country, calendar.region, like))
    if year > calendar.filled_to:
        calendar.filled_to = year
        calendar.save(update_fields=["filled_to", "updated_at"])


@transaction.atomic
def change_country(calendar: HolidayCalendar, country: str, region: str, today: date) -> None:
    """Swap the country's days from 1 January of this year on. Own days and earlier years stay."""
    before = (calendar.country, calendar.region)
    calendar.country, calendar.region = country, region
    calendar.save(update_fields=["country", "region", "updated_at"])
    old = Holiday.objects.filter(calendar=calendar, is_from_country=True, date__gte=date(today.year, 1, 1))
    by_year = {}
    for day in old:
        by_year.setdefault(day.date.year, []).append(day)
    old.delete()
    for year in range(today.year, max(calendar.filled_to, today.year + 1) + 1):
        _add(calendar, year, _marks(*before, by_year.get(year, ())) if before[0] == country else {})
