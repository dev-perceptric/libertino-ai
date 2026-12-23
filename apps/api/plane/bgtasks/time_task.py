# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Reminds people about missing hours, weeks that wait for a yes, and timers that still run."""

# Third party imports
from celery import shared_task

# Module imports
from plane.utils import time_reminders


@shared_task
def remind_about_time() -> None:
    """Every fifteen minutes, because each workspace has its own nine o'clock. Nobody hears the same thing twice."""
    time_reminders.missing_hours()
    time_reminders.weeks_to_approve()
    time_reminders.running_timers_to_check()
