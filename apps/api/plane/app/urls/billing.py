# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

from django.urls import path

from plane.app.views.billing.invoice import InvoiceChoicesEndpoint
from plane.app.views.billing.settings import (
    BillingSettingsEndpoint,
    ClientBillingEndpoint,
    TaxRateEndpoint,
    TaxRatesEndpoint,
)

WORKSPACE = "workspaces/<str:slug>/"

urlpatterns = [
    path(f"{WORKSPACE}billing-settings/", BillingSettingsEndpoint.as_view(), name="billing-settings"),
    path(f"{WORKSPACE}tax-rates/", TaxRatesEndpoint.as_view(), name="tax-rates"),
    path(f"{WORKSPACE}tax-rates/<uuid:rate_id>/", TaxRateEndpoint.as_view(), name="tax-rate"),
    path(f"{WORKSPACE}clients/<uuid:company_id>/billing/", ClientBillingEndpoint.as_view(), name="client-billing"),
    path(f"{WORKSPACE}invoices/choices/", InvoiceChoicesEndpoint.as_view(), name="invoice-choices"),
]
