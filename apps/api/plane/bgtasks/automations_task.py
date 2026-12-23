# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Rules that work on their own, outside of the request that started them."""

# Third party imports
from celery import shared_task

# Module imports
from plane.utils.automations import clock, engine, runs
from plane.utils.exception_logger import log_exception


@shared_task
def run_automation(run_id):
    try:
        runs.execute(run_id)
    except Exception as error:
        log_exception(error)


@shared_task
def hear(event):
    """An event that doesn't come from the workspace's history."""
    engine.on_event(event)


@shared_task
def tick():
    """Every five minutes: rules that wait for a day, and runs that got stuck."""
    try:
        clock.tick()
    except Exception as error:
        log_exception(error)


@shared_task
def clean_up():
    try:
        clock.clean_up()
    except Exception as error:
        log_exception(error)
