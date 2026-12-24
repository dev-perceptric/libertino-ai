# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""A deal with services, straight into the database: for tests about numbers, without views in between."""

from datetime import date
from decimal import Decimal

from plane.db.models import Budget, BudgetSection, ClientCompany, Deal, Service
from plane.tests.factories import WorkspaceFactory
from plane.utils.deals import stages_of

TODAY = date(2026, 12, 22)

HOURS = {"name": "Design", "quantity": "40", "price": "100"}
AS_THEY_COME = {"name": "Copywriting", "price": "100"}
FIXED = {"name": "Homepage", "billing": "fixed", "unit": "piece", "quantity": "1", "price": "6000"}


def number(value):
    return None if value is None else Decimal(str(value))


def add_lines(budget, lines, sections=None):
    """``section`` of a line is the name of one. Sections come in the order they're first named."""
    sections = {} if sections is None else sections
    made = []
    for position, line in enumerate(lines, start=budget.services.count() + 1):
        line = {
            key: number(value) if key in ("quantity", "price", "discount") else value for key, value in line.items()
        }
        name = line.pop("section", None)
        if name and name not in sections:
            sections[name] = BudgetSection.objects.create(budget=budget, name=name, sort_order=len(sections) + 1)
        made.append(
            Service.objects.create(budget=budget, section=sections.get(name), **{"sort_order": position, **line})
        )
    return made


def offer(*lines, name="New website", kind="one_off", months=None, currency="USD", rate=None, client=None, **fields):
    """The deal, with its budget and client."""
    if client is None:
        workspace = WorkspaceFactory(name="Northside", currency="USD")
        client = ClientCompany.objects.create(
            workspace=workspace, name="Riverside Coffee", currency=currency, hourly_rate=number(rate)
        )
    workspace = client.workspace
    budget = Budget.objects.create(
        **{"workspace": workspace, "client": client, "name": name, "state": "proposed", "currency": currency},
        **{"number": f"BUD-{workspace.budgets.count() + 1:04}", "kind": kind},
        every="month" if kind == "retainer" else "",
    )
    add_lines(budget, lines)
    return Deal.objects.create(
        **{"workspace": workspace, "client": client, "budget": budget, "name": name, "months": months},
        **{"stage": stages_of(workspace)[0], "opened_on": TODAY, **fields},
    )
