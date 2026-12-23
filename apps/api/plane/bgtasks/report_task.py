# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Reports and files that take longer than a page can wait."""

# Third party imports
from celery import shared_task

# Module imports
from plane.db.models import ReportExport, User, Workspace
from plane.utils.reporting import answers, export


@shared_task
def run_slow_report(job, user_id, workspace_id, question):
    user = User.objects.filter(pk=user_id).first()
    workspace = Workspace.objects.filter(pk=workspace_id).first()
    if user and workspace:
        answers.finish_job(job, user, workspace, question)


@shared_task
def export_report(export_id):
    asked = ReportExport.objects.filter(pk=export_id).select_related("owner", "workspace").first()
    if asked:
        export.finish_export(asked)


@shared_task
def delete_old_exports():
    export.clean_up_exports()
