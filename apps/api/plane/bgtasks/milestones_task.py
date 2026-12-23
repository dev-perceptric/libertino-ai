# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""The email a client gets when a milestone moves and the team chose to tell them."""

# Python imports
from datetime import date

# Third party imports
from celery import shared_task

# Django imports
from django.utils import timezone

# Module imports
from plane.bgtasks.client_portal_task import _send
from plane.utils.exception_logger import log_exception


def day_text(day, today):
    """A day the way people write it, with the year only when it isn't this one."""
    text = f"{day.day} {day:%B}"
    return text if day.year == today.year else f"{text} {day.year}"


@shared_task
def milestone_moved(milestone_id, company_id, old_date, new_date, reason):
    # plane.utils.milestones starts this task, so it can't be imported before it
    from plane.utils.milestones import joined_emails, visible_milestones

    try:
        # The client is checked again: while this waited, the milestone can have gone to another one
        milestone = (
            visible_milestones([company_id]).select_related("project__workspace").filter(pk=milestone_id).first()
        )
        if milestone is None:
            return
        workspace = milestone.project.workspace
        today = timezone.now().date()
        heading = f"{milestone.name} moved to {day_text(date.fromisoformat(new_date), today)}"
        _send(
            joined_emails(company_id),
            workspace,
            path=f"/portal/{workspace.slug}/",
            subject=heading,
            heading=heading,
            body=f"It was planned for {day_text(date.fromisoformat(old_date), today)}.",
            quote=reason,
            button="Open your portal",
        )
    except Exception as e:
        log_exception(e)
