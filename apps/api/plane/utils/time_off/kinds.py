# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""The kinds of time off, and opening each year."""

# Python imports
from decimal import Decimal

# Django imports
from django.db import transaction

# Module imports
from plane.db.models import TimeOffKind, TimeOffSettings, TimeOffType

# The app names these in the reader's language until someone renames them
PRESETS = (
    {
        "preset": "holiday",
        "icon": "globe_outline",
        "color": "green",
        "has_limit": True,
        "per_year": Decimal(25),
        "carry_limit": Decimal(5),
        "carry_until": "03-31",
    },
    {"preset": "sick", "icon": "callout_outline", "color": "red", "needs_approval": False},
    {"preset": "unpaid", "icon": "calendar_outline", "color": "gray", "is_paid": False},
    {
        "preset": "elsewhere",
        "icon": "home_outline",
        "color": "blue",
        "type": TimeOffType.REMOTE,
        "needs_approval": False,
        "is_private": False,
    },
)


def set_up(workspace) -> TimeOffSettings:
    """The settings of time off here. The first time, they're made together with the four kinds."""
    with transaction.atomic():
        row, is_new = TimeOffSettings.objects.get_or_create(workspace=workspace)
        if is_new:
            TimeOffKind.objects.bulk_create(
                TimeOffKind(workspace=workspace, sort_order=(position + 1) * 1000, **values)
                for position, values in enumerate(PRESETS)
            )
    return row
