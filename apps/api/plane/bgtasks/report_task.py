# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Reports and files that take longer than a page can wait, and reports that are sent by themselves."""

# Third party imports
from celery import shared_task

# Module imports
from plane.db.models import Report, ReportExport, ReportSchedule, User, Workspace
from plane.utils.reporting import answers, export, schedule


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


@shared_task
def send_due_reports():
    schedule.hand_out_due_reports()


def find_schedule(schedule_id):
    """Unless it was turned off or deleted a moment ago."""
    return (
        ReportSchedule.objects.filter(pk=schedule_id, state=ReportSchedule.State.ON, report__deleted_at__isnull=True)
        .select_related("workspace", "report__workspace", "owner")
        .first()
    )


@shared_task
def send_scheduled_report(schedule_id, day, user_id=None, email=None):
    found = find_schedule(schedule_id)
    user = User.objects.filter(pk=user_id).first() if user_id else None
    if found and (user or email):
        schedule.send_to_one(found, day, user=user, email=email)


@shared_task
def send_outside_note(schedule_id, problem):
    found = find_schedule(schedule_id)
    if found and found.owner:
        schedule.send_problem(found, problem)


@shared_task
def send_test_report(report_id, user_id, day, format):
    report = Report.objects.filter(pk=report_id).select_related("workspace").first()
    user = User.objects.filter(pk=user_id).first()
    if report and user:
        schedule.send_to_user(report, user, day, format, skips_empty=False)
