# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Hours that need a yes: a person sends a week, and an approver answers it."""

# Module imports
from plane.utils.budget import approved_time, live_time

# The key in ApprovalSetting, and the module
KIND = "time"


def month_is_approved(period) -> bool:
    """Whether nothing in this month of a retainer still waits for a yes. Until then it takes changes."""
    days = (period.starts_on, period.ends_on)
    entries = live_time().filter(service__budget_id=period.budget_id, date__range=days)
    return not entries.filter(~approved_time()).exists()
