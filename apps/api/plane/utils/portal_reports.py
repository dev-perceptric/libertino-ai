# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""What a client gets of the reports about them, named field by field. Only what was published, as it was that day."""

# Django imports
from django.db.models import Exists, OuterRef

# Module imports
from plane.db.models import ClientReport, ClientReportState
from plane.utils.client_portal import person_name
from plane.utils.client_report_files import COPIES
from plane.utils.portal_invoices import readable_companies


def visible_reports(companies):
    """Everything these clients can open. An earlier version keeps its own address."""
    reports = ClientReport.objects.filter(client__in=companies, state=ClientReportState.PUBLISHED)
    return reports.select_related("client", "workspace", "published_by").defer("content", "plain_content")


def newest_reports(companies):
    """The last version of each. A draft of the next one changes nothing yet."""
    newer = ClientReport.objects.filter(replaces=OuterRef("pk"), state=ClientReportState.PUBLISHED)
    return visible_reports(companies).filter(~Exists(newer)).order_by("-first_day", "-published_at")


def copy_for(report, view) -> str:
    """Amounts and invoices are for whoever handles invoices at this client, and for an admin's preview."""
    return "full" if report.client_id in readable_companies(view) else "plain"


def newest_version(report):
    """The id of the version that took its place, if there is one."""
    newer = ClientReport.objects.filter(
        **{
            name: getattr(report, name) for name in ("client", "first_day", "last_day", "is_whole_client", "budget_ids")
        },
        state=ClientReportState.PUBLISHED,
        version__gt=report.version,
    )
    return newer.order_by("-version").values_list("id", flat=True).first()


def client_report_row(report) -> dict:
    return {
        "id": str(report.id),
        "company_name": report.client.name,
        "first_day": report.first_day.isoformat(),
        "last_day": report.last_day.isoformat(),
        "version": report.version,
        "published_at": report.published_at,
        "published_by": person_name(report.published_by),
    }


def client_report_page(report, copy) -> dict:
    content, document = COPIES[copy]
    newer_id = newest_version(report)
    return {
        "id": str(report.id),
        "version": report.version,
        "published_at": report.published_at,
        "published_by": person_name(report.published_by),
        "newer_id": str(newer_id) if newer_id else None,
        "has_pdf": getattr(report, f"{document}_id") is not None,
        "content": getattr(report, content),
    }


def client_reports_section(companies, contacts) -> str | None:
    """Reports are on the page with documents."""
    return "documents" if visible_reports(companies).exists() else None
