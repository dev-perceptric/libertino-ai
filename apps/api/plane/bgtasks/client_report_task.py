# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""What happens by itself around reports for clients: a draft each month, and after publishing both PDFs and an email
to everyone who joined."""

# Python imports
import time
from datetime import date, timedelta
from zoneinfo import ZoneInfo

# Third party imports
from celery import shared_task

# Django imports
from django.db import transaction
from django.utils import timezone

# Module imports
from plane.bgtasks.client_portal_task import _send
from plane.db.models import ClientContact, ClientReport, ClientReportSettings, ClientReportState, PeriodLength
from plane.utils.client_portal import portal_settings_data
from plane.utils.client_report_files import COPIES, is_a_month, period_words, store_pdf
from plane.utils.documents import DocumentError, UnsupportedLetters
from plane.utils.exception_logger import log_exception
from plane.utils.modules import module_on
from plane.utils.notify import notify
from plane.utils.working_time import WorkCalendar

TRIES = 3
SECONDS_BETWEEN = 2
SECONDS_BEFORE_MAILING_AGAIN = 300
MORNING = 7
# After that the month is old news, for example when nothing ran for a while
DAYS_TO_MAKE_DRAFTS = 7


def _published(report_id) -> ClientReport | None:
    reports = ClientReport.objects.select_related("client", "workspace", "owner", "published_by", "replaces")
    return reports.filter(pk=report_id, state=ClientReportState.PUBLISHED).first()


@shared_task
def store_client_report(report_id):
    """Make the PDFs that aren't there yet. The emails go out either way, because the page is what they open."""
    report = _published(report_id)
    if report is None:
        return
    try:
        if not all([_store(report, copy) for copy in COPIES]):
            _tell(report, "no_pdf", *_no_pdf(report))
    except Exception as error:
        log_exception(error)
    send_client_report.delay(str(report_id))


def _store(report, copy) -> bool:
    if getattr(report, COPIES[copy][1]):
        return True
    for left in reversed(range(TRIES)):
        try:
            store_pdf(report, copy)
            return True
        except UnsupportedLetters:
            # Whoever published it saw this first, and trying again never helps
            return True
        except DocumentError as error:
            if left:
                time.sleep(SECONDS_BETWEEN)
            else:
                log_exception(error)
    return False


def _no_pdf(report):
    return {}, {
        "subject": f"The PDF of {report.client.name}'s report wasn't made",
        "heading": f"The PDF of {report.client.name}'s report wasn't made",
        "body": "The report itself is published, and your client can read it. Open the report to try again.",
        "button": "Open the report",
    }


@shared_task
def send_client_report(report_id, attempt=1) -> int:
    """Tell everyone at the client who joined, once each. Returns how many it couldn't reach."""
    report = _published(report_id)
    if report is None:
        return 0
    contacts = ClientContact.objects.filter(
        company=report.client_id, invited_at__isnull=False, user__is_active=True, company__archived_at__isnull=True
    )
    people = {}
    for contact in contacts.select_related("user").order_by("created_at"):
        people.setdefault(contact.user.email, []).append(str(contact.id))
    failed = []
    for email, ids in people.items():
        # Whoever writes them down sends it, so two workers never both do
        if not _write_down(report.id, ids):
            continue
        try:
            _send([email], report.workspace, path=page_path(report), **_words(report))
        except Exception as error:
            log_exception(error)
            _write_down(report.id, ids, undo=True)
            failed.append(email)
    if failed and attempt < TRIES:
        later = {"args": [str(report_id), attempt + 1], "countdown": SECONDS_BEFORE_MAILING_AGAIN}
        send_client_report.apply_async(**later)
    elif failed:
        _tell(report, "not_delivered", *_not_delivered(report, failed))
    return len(failed)


def _write_down(report_id, ids, undo=False) -> bool:
    """Whether these contacts weren't in the list of people who got the email yet."""
    with transaction.atomic():
        report = ClientReport.objects.select_for_update().get(pk=report_id)
        is_there = bool(set(ids) & set(report.emailed))
        if undo:
            report.emailed = [known for known in report.emailed if known not in ids]
        elif not is_there:
            report.emailed = [*report.emailed, *ids]
        report.save(update_fields=["emailed", "updated_at"])
    return not is_there


def page_path(report) -> str:
    return f"/portal/{report.workspace.slug}/reports/{report.id}"


def _words(report) -> dict:
    """No amounts, and no names of invoices: not everyone who gets this may see them."""
    from plane.utils.budget_periods import day_name

    us = portal_settings_data(report.workspace)["name"]
    days, is_new = period_words(report), report.replaces is None
    name = f"{days} report from {us}" if is_a_month(report) else f"report from {us} about {days}"
    if is_new:
        body = "Here's what we finished, and what's coming next."
    else:
        first = report.replaces.published_at.astimezone(ZoneInfo(report.workspace.timezone)).date()
        body = f"This version replaces the one from {day_name(first)}."
    heading = f"Your {days} report is ready" if is_a_month(report) else "Your report is ready"
    return {
        "subject": f"Your {name}" if is_new else f"An updated {name}",
        "heading": heading if is_new else heading.replace("is ready", "has a new version"),
        "body": body,
        "button": "Read your report",
    }


def _not_delivered(report, emails):
    others = f" and {len(emails) - 1} more" if len(emails) > 1 else ""
    text = f"The email about {report.client.name}'s report didn't reach {emails[0]}{others}"
    return {"email": emails[0], "more": len(emails) - 1}, {
        "subject": text,
        "heading": text,
        "body": "The report itself is published, and they find it in their portal. Check the address.",
        "button": "Open the report",
    }


def _tell(report, what, params, email):
    notify(
        [report.owner or report.published_by],
        workspace=report.workspace,
        module="reports",
        record=report,
        text_key=f"client_reports.notify.{what}",
        params={"client": report.client.name, **params},
        url=f"/{report.workspace.slug}/reports/client-reports/{report.id}/",
        email=email,
    )


# A draft each month


@shared_task
def make_drafts_of_the_month():
    make_monthly_drafts(timezone.now())


def make_monthly_drafts(now) -> int:
    """A draft about last month for every client that has it switched on. Returns how many it made.

    A month that had a report before is done, also when that report was deleted. One that breaks is tried again an
    hour later.
    """
    from plane.utils.budget_periods import period_of

    rows = ClientReportSettings.objects.filter(
        makes_drafts=True, client__archived_at__isnull=True, workspace__deleted_at__isnull=True
    )
    made, is_on = 0, {}
    for row in rows.select_related("client", "workspace").order_by("created_at"):
        workspace = row.workspace
        here = now.astimezone(ZoneInfo(workspace.timezone))
        if here.hour < MORNING:
            continue
        month, _ = period_of(here.date(), PeriodLength.MONTH)
        first_day, last_day = period_of(month - timedelta(days=1), PeriodLength.MONTH)
        if ClientReport.all_objects.filter(client=row.client, first_day=first_day, last_day=last_day).exists():
            continue
        if not is_on.setdefault(workspace.slug, module_on(workspace.slug, "reports")):
            continue
        try:
            made += _make_draft(row, here.date(), first_day, last_day)
        except Exception as error:
            log_exception(error)
    return made


def _make_draft(row, today, first_day, last_day) -> bool:
    # They need the sums, which reach this file
    from plane.utils import client_reports
    from plane.utils.client_report_content import gather, is_empty

    scope, person = client_reports.who_hears(row)
    if scope is None:
        return False
    # The first day in this month they work
    month = today.replace(day=1)
    calendar = WorkCalendar(row.workspace, [person.id], month, today, absences=False)
    first = first_working_day(calendar, person.id, month, today)
    if first is None or today >= first + timedelta(days=DAYS_TO_MAKE_DRAFTS):
        return False
    with transaction.atomic():
        report = client_reports.make_report(scope, first_day, last_day, by=person, is_by_itself=True)
        if is_empty(gather(report)):
            transaction.set_rollback(True)
            return False
        params = {"starts_on": first_day.isoformat(), "ends_on": last_day.isoformat(), "every": "month"}
        _tell(report, "ready", params, None)
    return True


def first_working_day(calendar, person_id, month: date, until: date) -> date | None:
    days = (month + timedelta(days=number) for number in range((until - month).days + 1))
    return next((day for day in days if calendar.working(person_id, day) > 0), None)
