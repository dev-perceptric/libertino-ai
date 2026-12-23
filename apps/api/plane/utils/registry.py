# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""How features plug into the shared parts. Each list holds dotted paths, loaded when they're used."""

# Django imports
from django.utils.module_loading import import_string

APPROVAL_KINDS = []  # ApprovalKind classes
EVENT_LISTENERS = ["plane.utils.automations.engine.on_event"]  # fn(event: dict) -> None
ABSENCES = []  # See working_time
CLOSE_CHECKS = [  # CloseCheck classes
    "plane.utils.closing.OpenWork",
    "plane.utils.closing.OpenReviews",
    "plane.utils.closing.WaitingRequests",
    "plane.utils.closing.LoggedHours",
    "plane.utils.closing.OpenTimers",
    "plane.utils.repeating_closing.RepeatingWorkCheck",
    "plane.utils.budget_closing.ClientBudgets",
    "plane.utils.invoice_closing.ClientInvoices",
]
TEMPLATE_PARTS = ["plane.utils.milestones.MilestoneTemplatePart"]  # TemplatePart classes
PORTAL_SECTIONS = [  # fn(companies, contacts) -> str | None
    "plane.utils.shared_pages.documents_section",
    "plane.utils.portal_budget.budget_section",
    "plane.utils.portal_invoices.invoices_section",
]
INVOICE_SOURCES = [  # InvoiceSource classes
    "plane.utils.invoice_sources.Hours",
    "plane.utils.invoice_sources.FixedPrice",
    "plane.utils.invoice_sources.Month",
]
PERIOD_CLOSE_CHECKS = [  # fn(period) -> bool: whether this month of a retainer may close
    "plane.utils.invoice_closing.fee_is_invoiced",
]


def load(paths):
    return [import_string(path) for path in paths]
