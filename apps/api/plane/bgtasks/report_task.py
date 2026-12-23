# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Reports that take longer than a page can wait."""

# Third party imports
from celery import shared_task

# Module imports
from plane.db.models import User, Workspace
from plane.utils.reporting import answers


@shared_task
def run_slow_report(job, user_id, workspace_id, question):
    user = User.objects.filter(pk=user_id).first()
    workspace = Workspace.objects.filter(pk=workspace_id).first()
    if user and workspace:
        answers.finish_job(job, user, workspace, question)
