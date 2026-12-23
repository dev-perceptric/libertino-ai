# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""What happens to deals without anybody waiting for it."""

# Django imports
from django.db.models import Exists, OuterRef
from django.utils import timezone

# Third party imports
from celery import shared_task

# Module imports
from plane.db.models import DealStep, Workspace
from plane.utils.deal_steps import remind
from plane.utils.exception_logger import log_exception
from plane.utils.modules import module_on


@shared_task
def remind_of_steps():
    """Runs every hour, because morning comes at another hour in each timezone."""
    now = timezone.now()
    waiting = DealStep.objects.filter(
        deal__workspace=OuterRef("pk"), done_at__isnull=True, reminded_at__isnull=True, due_on__isnull=False
    )
    for workspace in Workspace.objects.filter(Exists(waiting)):
        try:
            if module_on(workspace.slug, "sales"):
                remind(workspace, now)
        except Exception as error:
            log_exception(error)
