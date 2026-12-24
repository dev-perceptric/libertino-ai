# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Invoices that make themselves: the parts of payment plans, and the months of retainers.

They import the sums inside, because those reach this file.
"""

# Python imports
from zoneinfo import ZoneInfo

# Third party imports
from celery import shared_task

# Django imports
from django.db.models import Q
from django.utils import timezone

# Module imports
from plane.db.models import Workspace
from plane.utils.exception_logger import log_exception
from plane.utils.modules import module_on

# So drafts are there when people start their day
FIRST_HOUR = 6


@shared_task
def make_planned_invoices():
    """Runs every quarter of an hour. What was made already isn't made again, so a run that got lost does no harm."""
    from plane.utils.payment_plans import bill_due_parts, workspaces_with_plans
    from plane.utils.planned_invoices import bill_retainers, billing_retainers

    retainers = billing_retainers().order_by().values("workspace_id")
    workspaces = Workspace.objects.filter(Q(id__in=workspaces_with_plans()) | Q(id__in=retainers))
    for workspace in workspaces.order_by("id"):
        try:
            if timezone.now().astimezone(ZoneInfo(workspace.timezone)).hour < FIRST_HOUR:
                continue
            if module_on(workspace.slug, "billing"):
                bill_due_parts(workspace)
                bill_retainers(workspace)
        except Exception as error:
            log_exception(error)
