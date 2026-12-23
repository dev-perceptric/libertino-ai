# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Answers questions about reports: which one, for whom, and right away or in the background."""

# Python imports
import hashlib
import json
from datetime import date

# Django imports
from django.core.cache import cache
from django.utils import timezone

# Module imports
from plane.app.permissions import ROLE
from plane.db.models import Report, WorkspaceMember
from plane.utils.exception_logger import log_exception
from plane.utils.reporting.definition import clean_definition, with_page
from plane.utils.reporting.limits import JOB_SECONDS, PAGE_SECONDS, RECORDS_SECONDS, TooSlow, limited_time
from plane.utils.reporting.periods import ReportError
from plane.utils.reporting.query import Reader, report_records, run_report

JOB_KEPT = 10 * 60
TOO_LONG = "This report takes too long. Pick a shorter period or fewer groupings."


def is_on_team(user, workspace):
    return (
        user.is_active
        and WorkspaceMember.objects.filter(
            workspace=workspace, member=user, role__in=[ROLE.ADMIN.value, ROLE.MEMBER.value], is_active=True
        ).exists()
    )


def asked_definition(reader, report_id=None, definition=None):
    """The saved report, or that report with changes nobody saved yet, or a new one."""
    if not report_id:
        return clean_definition(definition, reader)
    report = Report.readable_by(reader.user, reader.workspace.slug).get(pk=report_id)
    saved = report.own_definition()
    definition = clean_definition(saved if definition is None else definition, reader, kept=saved)
    # The project it's placed in comes on top, whatever else changes
    return {**definition, "filters": [*definition["filters"], report.place()]} if report.project_id else definition


def run_answer(reader, question):
    """The answer to ``run/``. ``page`` holds the period and filters of the dashboard the report is on."""
    page = question.get("page") or {}
    definition = asked_definition(reader, question.get("report_id"), question.get("definition"))
    definition, ignored = with_page(definition, page)
    compare = "" if "compare" in ignored else page.get("compare") or ""
    answer = run_report(definition, reader, limit=question["limit"], offset=question["offset"], compare=compare)
    return {**answer, "ignored": ignored}


def records_answer(reader, question):
    definition = asked_definition(reader, question.get("report_id"), question.get("definition"))
    definition, _ = with_page(definition, question.get("page") or {})
    try:
        with limited_time(RECORDS_SECONDS):
            return report_records(
                definition,
                reader,
                question["keys"],
                question["column"],
                limit=question["limit"],
                offset=question["offset"],
            )
    except TooSlow:
        raise ReportError(TOO_LONG)


# Background jobs


def job_key(user_id, workspace_id, job):
    return f"report-job:{user_id}:{workspace_id}:{job}"


def run_or_start_job(user, workspace, question):
    """(answer, None), or (None, job) for a report that takes longer than someone wants to wait."""
    reader = Reader(user, workspace, date.fromisoformat(question["today"]), question["week_start"])
    try:
        with limited_time(PAGE_SECONDS):
            return run_answer(reader, question), None
    except TooSlow:
        return None, start_job(user, workspace, question)


def start_job(user, workspace, question):
    from plane.bgtasks.report_task import run_slow_report

    # The same question has the same job, so loading the page again doesn't pile up work
    job = hashlib.sha256(json.dumps(question, sort_keys=True).encode()).hexdigest()[:40]
    key = job_key(user.id, workspace.id, job)
    if not cache.add(key, {"state": "running"}, JOB_KEPT):
        if (cache.get(key) or {}).get("state") == "running":
            return job
        cache.set(key, {"state": "running"}, JOB_KEPT)
    run_slow_report.delay(job, str(user.id), str(workspace.id), question)
    return job


def finish_job(job, user, workspace, question):
    key = job_key(user.id, workspace.id, job)
    if not is_on_team(user, workspace):
        cache.delete(key)
        return
    try:
        # A request turns on the reader's timezone. Here it's up to us
        with timezone.override(user.user_timezone), limited_time(JOB_SECONDS):
            reader = Reader(user, workspace, date.fromisoformat(question["today"]), question["week_start"])
            found = {"state": "done", "answer": run_answer(reader, question)}
    except TooSlow:
        found = {"state": "failed", "error": {"error": TOO_LONG}, "status": 400}
    except ReportError as error:
        found = {"state": "failed", "error": error.payload, "status": error.status}
    except Report.DoesNotExist:
        found = {"state": "failed", "error": {"error": "This report isn't there anymore."}, "status": 404}
    except Exception as error:
        log_exception(error)
        found = {"state": "failed", "error": {"error": "We couldn't make this report. Try again."}, "status": 400}
    cache.set(key, found, JOB_KEPT)
