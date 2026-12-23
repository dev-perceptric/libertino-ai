# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Hands each change to whoever listens: automations, webhooks and what comes later."""

# Third party imports
from celery import shared_task

# Module imports
from plane.utils import registry
from plane.utils.exception_logger import log_exception


@shared_task
def publish_event(event: dict) -> None:
    """Runs once for every change, after it's saved. A listener that fails doesn't stop the next."""
    for path in registry.EVENT_LISTENERS:
        try:
            [listener] = registry.load([path])
            listener(event)
        except Exception as e:
            log_exception(e)
