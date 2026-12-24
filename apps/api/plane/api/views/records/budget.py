# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

# Third party imports
from rest_framework.response import Response

# Module imports
from plane.api.views.records.base import PAGE, READ_ONLY, TEAM, KeyView, Shape
from plane.app.permissions import allow_permission
from plane.app.views.budget.budget import BudgetEndpoint, BudgetsEndpoint
from plane.utils.api import asked_page
from plane.utils.openapi.decorators import record_docs

# The second half is only in the answer for people who see the amounts of this budget
BUDGET = Shape(
    *("id", "number", "name", "state", "kind", "every", "client_id", "client_name", "project_id", "owner_id"),
    *("currency", "starts_on", "ends_on"),
    *("planned_minutes", "worked_minutes", "used_minutes", "left_minutes", "waiting_minutes"),
    *("total", "used", "earned", "left", "invoiced", "to_invoice", "on_drafts", "po_number"),
)


class BudgetsAPI(KeyView, BudgetsEndpoint):
    shape = BUDGET
    http_method_names = READ_ONLY
    # Not ``with_profit``: what people cost stays in the app
    reads = PAGE | {"state", "client", "project"}

    @record_docs(operation_id="list_budgets", summary="List budgets")
    @allow_permission(TEAM, level="WORKSPACE")
    def get(self, request, slug):
        """In the order of the app, which looks at all of them: what needs a look first."""
        page = asked_page(request)
        rows = super().get(request, slug=slug).data["budgets"]
        return Response({"results": rows[page], "total": len(rows)})


class BudgetAPI(KeyView, BudgetEndpoint):
    shape = BUDGET
    http_method_names = READ_ONLY
