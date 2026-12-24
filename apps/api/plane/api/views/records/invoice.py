# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

# Module imports
from plane.api.views.records.base import PAGE, READ_ONLY, KeyView, Shape
from plane.app.views.billing.invoice import InvoiceEndpoint, InvoicesEndpoint

ROW = (
    *("id", "kind", "number", "state", "is_overdue", "client_id", "client_name", "currency", "date", "due_date"),
    *("subtotal", "tax", "total", "still_to_pay", "sent_at"),
)
LINE = Shape("id", "budget_id", "text", "quantity", "unit", "price", "discount", "amount")


class InvoicesAPI(KeyView, InvoicesEndpoint):
    shape = Shape(*ROW)
    http_method_names = READ_ONLY
    reads = PAGE | {"state", "client", "budget", "search", "age", "from", "to"}


class InvoiceAPI(KeyView, InvoiceEndpoint):
    shape = Shape(*ROW, "reference", "po_number", "paid_on", lines=[LINE])
    http_method_names = READ_ONLY
