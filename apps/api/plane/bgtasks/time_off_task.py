# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Gives everyone their days when a new year of time off starts."""

# Third party imports
from celery import shared_task

# Module imports
from plane.db.models import Workspace
from plane.utils.exception_logger import log_exception
from plane.utils.modules import module_on
from plane.utils.time_off.kinds import open_years
from plane.utils.time_tracking import latest_date


@shared_task
def open_all_years() -> None:
    """Once a day. Years that were missed follow in order, and a second run changes nothing."""
    for workspace in Workspace.objects.filter(
        time_off_settings__deleted_at__isnull=True, time_off_settings__isnull=False
    ):
        try:
            if module_on(workspace.slug, "time_off"):
                open_years(workspace, latest_date())
        except Exception as e:
            log_exception(e)
