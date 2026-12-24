# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

# Module imports
from plane.api.views.records.base import PAGE, READ_ONLY, KeyView, Shape
from plane.app.views.budget.expense import ExpenseEndpoint, ExpenseSerializer, ExpensesEndpoint

FIELDS = frozenset(ExpenseSerializer().fields)
# ``markup`` and ``billable_amount`` are only there for people who see the amounts of the budget
EXPENSE = Shape(
    *("id", "number", "date", "vendor", "text", "payer", "state", "amount", "tax", "currency", "net_amount"),
    *("markup", "billable_amount", "has_receipt"),
    budget=Shape("id", "name"),
    line=Shape("id", "name"),
    client=Shape("id", "name"),
    person=Shape("id", "name"),
)


class ExpensesAPI(KeyView, ExpensesEndpoint):
    shape = EXPENSE
    http_method_names = [*READ_ONLY, "post"]
    takes = {"post": FIELDS}
    reads = PAGE | {"budget", "client", "person", "state", "since", "until"}


class ExpenseAPI(KeyView, ExpenseEndpoint):
    shape = EXPENSE
    http_method_names = [*READ_ONLY, "patch", "delete"]
    takes = {"patch": FIELDS}
