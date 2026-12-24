# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""What each group of invoices comes to, and the export for a bookkeeper."""

# Django imports
from django.http import HttpResponseRedirect

# Third party imports
from rest_framework import serializers, status
from rest_framework.response import Response

# Module imports
from plane.app.permissions import allow_permission
from plane.app.views.billing.base import TEAM, BillingBaseView, checked, refuse
from plane.app.views.billing.invoice import FiltersSerializer, asked_filters
from plane.db.models import ExportState, InvoiceExport
from plane.utils.invoice_export import download_link, start_export, state_of
from plane.utils.who_owes import totals

EXPORT = "export invoices"


class TotalsEndpoint(BillingBaseView):
    @allow_permission(TEAM, level="WORKSPACE")
    def get(self, request, slug):
        self.check_sees_some()
        filters = asked_filters(checked(FiltersSerializer, request.query_params))
        filters.pop("states", None)
        return Response({"currencies": totals(self.invoices(), self.today, **filters)})


class PeriodSerializer(serializers.Serializer):
    def get_fields(self):
        # Both are needed here. The first is a word of Python, so it can't be written as a field
        return {"from": serializers.DateField(), "to": serializers.DateField()}


class ExportsBaseView(BillingBaseView):
    def initial(self, request, *args, **kwargs):
        super().initial(request, *args, **kwargs)
        self.check_sees_all(EXPORT)

    def export(self, export_id):
        return InvoiceExport.objects.select_related("asset").get(pk=export_id, workspace=self.workspace)

    @staticmethod
    def data(export):
        return {
            "id": str(export.id),
            "state": state_of(export),
            "from": export.first_day.isoformat(),
            "to": export.last_day.isoformat(),
            "invoice_count": export.invoice_count,
            "has_file": export.asset_id is not None,
        }


class InvoiceExportsEndpoint(ExportsBaseView):
    @allow_permission(TEAM, level="WORKSPACE")
    def post(self, request, slug):
        asked = checked(PeriodSerializer, request.data)
        export = start_export(self.workspace, asked["from"], asked["to"], by=request.user)
        return Response(self.data(export), status=status.HTTP_202_ACCEPTED)


class InvoiceExportEndpoint(ExportsBaseView):
    @allow_permission(TEAM, level="WORKSPACE")
    def get(self, request, slug, export_id):
        return Response(self.data(self.export(export_id)))


class InvoiceExportFileEndpoint(ExportsBaseView):
    @allow_permission(TEAM, level="WORKSPACE")
    def get(self, request, slug, export_id):
        export = self.export(export_id)
        if export.state != ExportState.READY:
            refuse("This file isn't ready yet.")
        if export.asset is None:
            refuse("This file is gone. They're kept for a week, so make a new one.")
        return HttpResponseRedirect(download_link(export, request))
