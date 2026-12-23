# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Emails about new kinds of records."""

# Third party imports
from celery import shared_task

# Module imports
from plane.bgtasks.client_portal_task import _send
from plane.db.models import User, Workspace
from plane.utils.exception_logger import log_exception


@shared_task
def send_record_emails(user_ids, workspace_id, url, subject, heading, body, button) -> None:
    """Send everyone their own message. The texts come from ``plane.utils.notify``."""
    try:
        emails = User.objects.filter(id__in=user_ids, is_active=True).exclude(email="").values_list("email", flat=True)
        workspace = Workspace.objects.get(pk=workspace_id)
        _send([email for email in emails if email], workspace, url, subject, heading, body, button)
    except Exception as e:
        log_exception(e)
