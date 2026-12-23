# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""The weeks of a workspace: when they start, and what's in one."""

# Python imports
from datetime import date, timedelta

# Module imports
from plane.db.models import TimeSettings
from plane.utils.budget import first_day_of_week


def settings_of(workspace) -> TimeSettings:
    """How this workspace deals with weeks. Not saved yet when nobody changed anything."""
    return TimeSettings.objects.filter(workspace=workspace).first() or TimeSettings(workspace=workspace)


def week_of(day: date, workspace) -> tuple[date, date]:
    """The first and last day of the week ``day`` is in."""
    first = first_day_of_week(day, settings_of(workspace).week_starts_on)
    return first, first + timedelta(days=6)
