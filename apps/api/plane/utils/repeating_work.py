# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Repeating work: the dates of a rule, and the copy that appears on each of them."""

# Python imports
from calendar import monthrange
from datetime import date, timedelta
from itertools import count

# Django imports
from django.utils import timezone

# Third party imports
import pytz

# Module imports
from plane.db.models import RepeatRule


def _month_date(month, day):
    """``month`` counts from year 0. The 31st is the last day in a shorter month."""
    year, month = divmod(month, 12)
    return date(year, month + 1, min(day, monthrange(year, month + 1)[1]))


def _steps(passed, every):
    """Counts the steps of a rhythm, from the last one that starts before ``passed`` units are over."""
    return (step * every for step in count(max(passed, 0) // every))


def _all_dates(rule, first):
    start = rule.starts_on
    if rule.unit == RepeatRule.Unit.DAY:
        for days in _steps((first - start).days, rule.every):
            yield start + timedelta(days=days)
    elif rule.unit == RepeatRule.Unit.WEEK:
        monday = start - timedelta(days=start.weekday())
        for weeks in _steps((first - monday).days // 7, rule.every):
            for weekday in sorted(rule.weekdays):
                yield monday + timedelta(days=weeks * 7 + weekday)
    else:
        months = 12 if rule.unit == RepeatRule.Unit.YEAR else 1
        month = start.year * 12 + start.month - 1
        passed = (first.year * 12 + first.month - 1 - month) // months
        for steps in _steps(passed, rule.every):
            yield _month_date(month + steps * months, rule.month_day)


def dates_from(rule, first):
    """The rule's dates from ``first`` on, in order, up to its end date. Without one they go on and on."""
    first = max(first, rule.starts_on)
    try:
        for day in _all_dates(rule, first):
            if rule.ends_on and day > rule.ends_on:
                return
            if day >= first:
                yield day
    except (OverflowError, ValueError):
        # After the year 9999
        return


def first_fit(rule, wish):
    """The first day from ``wish`` on that is one of the days picked. The rhythm then counts from there."""
    fields = {"unit": rule.unit, "every": 1, "weekdays": rule.weekdays, "month_day": rule.month_day}
    return next(dates_from(RepeatRule(**fields, starts_on=wish), wish), None)


def project_today(project):
    """Today where the project is."""
    return timezone.now().astimezone(pytz.timezone(project.timezone)).date()
