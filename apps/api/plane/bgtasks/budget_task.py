# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Opens and closes the months of retainers, and says when a budget is nearly used up."""

# Django imports
from django.db import transaction

# Third party imports
from celery import shared_task

# Module imports
from plane.db.models import BudgetPeriod, PeriodState, Workspace
from plane.utils import budget_periods
from plane.utils.budget_limits import warn
from plane.utils.exception_logger import log_exception
from plane.utils.modules import module_on
from plane.utils.time_tracking import latest_date


@shared_task
def run_retainers():
    """Open the month that begins, and close the one that took time for long enough.

    Each budget is on its own: when one fails, the next run tries it again and the others go on. While Budgets
    is off nothing opens, and once it's back on the missed months are made.
    """
    to_open = budget_periods.retainers_to_open().select_related("workspace").order_by("workspace_id", "id")
    is_on = {}
    for budget in list(to_open):
        slug = budget.workspace.slug
        if slug not in is_on:
            is_on[slug] = module_on(slug, "budgets")
        if not is_on[slug]:
            continue
        try:
            with transaction.atomic():
                budget_periods.arrange_periods(budget)
        except Exception as error:
            log_exception(error)

    ended = BudgetPeriod.objects.filter(state=PeriodState.OPEN, ends_on__lt=latest_date(), budget__deleted_at=None)
    workspaces = Workspace.objects.filter(id__in=ended.order_by().values("budget__workspace_id"))
    for workspace in workspaces:
        try:
            if is_on.get(workspace.slug, module_on(workspace.slug, "budgets")):
                budget_periods.close_periods(workspace)
        except Exception as error:
            log_exception(error)


@shared_task
def check_budget(budget_id):
    """Tell the owner and the client when enough of a budget is used. Runs after every change of its numbers."""
    try:
        with transaction.atomic():
            warn(budget_id)
    except Exception as error:
        log_exception(error)
