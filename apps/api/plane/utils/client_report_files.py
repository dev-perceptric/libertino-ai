# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""The PDFs of a client report: one of each copy, stored when it's published, and drawn on the spot for a draft."""

# Python imports
from datetime import timedelta
from zoneinfo import ZoneInfo

# Django imports
from django.utils import timezone

# Third party imports
from rest_framework import status

# Module imports
from plane.db.models import ClientReport, PeriodLength, SentDocument
from plane.utils.documents import DocumentError, render_pdf, store_document

TEMPLATE = "client_report"
# What a copy holds, and where its PDF is
COPIES = {"full": ("content", "document"), "plain": ("plain_content", "plain_document")}
# The worker has given up by then
STILL_MAKING = timedelta(minutes=10)


class NotYet(DocumentError):
    status = status.HTTP_409_CONFLICT


def language_of(report) -> str:
    # It builds on the sums, which reach the background tasks
    from plane.utils.billing import billing_settings

    return report.client.language or billing_settings(report.workspace).language


def is_a_month(report) -> bool:
    from plane.utils.budget_periods import period_of

    return period_of(report.first_day, PeriodLength.MONTH) == (report.first_day, report.last_day)


def period_words(report, with_year=False) -> str:
    """ "December", or "December 1 to December 15"."""
    from plane.utils.budget_periods import day_name, period_name

    if is_a_month(report):
        return period_name(report.first_day, PeriodLength.MONTH, with_year)
    return f"{day_name(report.first_day)} to {day_name(report.last_day)}"


def file_name(report) -> str:
    days = period_words(report, True) if is_a_month(report) else f"{report.first_day} to {report.last_day}"
    return f"{report.client.name} {days}.pdf"


def _day_of(report, moment) -> str:
    """The day where the workspace is. What's coming, hours left and what's still to pay are about that day."""
    return moment.astimezone(ZoneInfo(report.workspace.timezone)).date().isoformat()


def draft_pdf(report, copy: dict) -> bytes:
    data = {**copy, "as_of": _day_of(report, timezone.now()), "is_draft": True}
    return render_pdf(report.workspace, TEMPLATE, data, language=language_of(report))


def store_pdf(report, copy: str) -> SentDocument:
    """Draw a published copy and keep it. Two workers may both make one, then the first stays."""
    content, field = COPIES[copy]
    document = store_document(
        report,
        template=TEMPLATE,
        data={**getattr(report, content), "as_of": _day_of(report, report.published_at)},
        filename=file_name(report),
        sent_by=report.published_by,
        language=language_of(report),
    )
    ClientReport.objects.filter(pk=report.pk, **{f"{field}__isnull": True}).update(**{field: document})
    report.refresh_from_db(fields=[field])
    return getattr(report, field)


def published_pdf(report, copy: str) -> SentDocument:
    """The stored file. One that was never made is made now, from what was published."""
    document = getattr(report, COPIES[copy][1])
    if document:
        return document
    if report.published_at > timezone.now() - STILL_MAKING:
        raise NotYet("The PDF is still being made. Try again in a minute.")
    return store_pdf(report, copy)
