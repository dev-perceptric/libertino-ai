# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Reminds clients of invoices that are still open, and says which invoices are late."""

# Third party imports
from celery import shared_task

# Module imports
from plane.utils.exception_logger import log_exception


@shared_task
def send_reminders():
    """Runs every quarter of an hour, because every client has their own nine o'clock."""
    # They build on the sums, which reach the tasks
    from plane.utils.reminders import remind_clients, tell_late

    for job in (tell_late, remind_clients):
        try:
            job()
        except Exception as error:
            log_exception(error)
