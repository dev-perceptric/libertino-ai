# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Reports in the client portal. They only read, and what's in them is decided in ``plane.utils.portal_reports``.

They work with Reports off, because what was sent to a client doesn't disappear.
"""

# Third party imports
from rest_framework import status
from rest_framework.exceptions import NotFound
from rest_framework.response import Response

# Module imports
from plane.app.views.plain_errors import PlainErrors
from plane.app.views.portal.client import PortalBaseView
from plane.utils.api import asked_page, refuse
from plane.utils.client_report_files import published_pdf
from plane.utils.documents import DocumentError, document_response
from plane.utils.portal_reports import (
    client_report_page,
    client_report_row,
    copy_for,
    newest_reports,
    visible_reports,
)


class PortalReportsBaseView(PlainErrors, PortalBaseView):
    http_method_names = ["get", "head", "options"]

    def get_report(self, report_id):
        report = visible_reports(self.companies).filter(pk=report_id).first()
        if report is None:
            raise NotFound("There's no report here that you can open.")
        return report


class PortalReportsEndpoint(PortalReportsBaseView):
    def get(self, request, slug):
        reports = newest_reports(self.companies)
        return Response(
            {"results": [client_report_row(row) for row in reports[asked_page(request)]], "total": reports.count()}
        )


class PortalReportEndpoint(PortalReportsBaseView):
    def get(self, request, slug, report_id):
        report = self.get_report(report_id)
        return Response(client_report_page(report, copy_for(report, self)))


class PortalReportPdfEndpoint(PortalReportsBaseView):
    def get(self, request, slug, report_id):
        report = self.get_report(report_id)
        try:
            document = published_pdf(report, copy_for(report, self))
            return document_response(document, inline=bool(request.query_params.get("inline")))
        except DocumentError as error:
            return refuse(str(error), getattr(error, "status", status.HTTP_400_BAD_REQUEST))
