# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Rules that work on their own, outside of the request that started them."""

# Third party imports
from celery import shared_task

# Module imports
from plane.utils.automations.engine import execute
from plane.utils.exception_logger import log_exception


@shared_task
def run_automation(run_id):
    try:
        execute(run_id)
    except Exception as error:
        log_exception(error)
