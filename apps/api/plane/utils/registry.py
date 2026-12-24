# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""How features plug into the shared parts. Each list holds dotted paths, loaded when they're used."""

# Django imports
from django.utils.module_loading import import_string

APPROVAL_KINDS = [  # ApprovalKind classes
    "plane.utils.time_approval.TimeWeekKind",
    "plane.utils.time_off.approval.TimeOffApproval",
]
EVENT_LISTENERS = [  # fn(event: dict) -> None
    "plane.utils.automations.engine.on_event",
    "plane.utils.payment_plans.on_milestone",
]
ABSENCES = ["plane.utils.time_off.away.absences"]  # See working_time
CLOSE_CHECKS = [  # CloseCheck classes
    "plane.utils.closing.OpenWork",
    "plane.utils.closing.OpenReviews",
    "plane.utils.closing.WaitingRequests",
    "plane.utils.closing.LoggedHours",
    "plane.utils.closing.OpenTimers",
    "plane.utils.repeating_closing.RepeatingWorkCheck",
    "plane.utils.planning.closing.PlannedBookings",
    "plane.utils.budget_closing.ClientBudgets",
    "plane.utils.closing.ClientDeals",
    "plane.utils.invoice_closing.ClientInvoices",
    "plane.utils.budget_closing.OpenBudgets",
]
TEMPLATE_PARTS = ["plane.utils.milestones.MilestoneTemplatePart"]  # TemplatePart classes
PORTAL_SECTIONS = [  # fn(companies, contacts) -> str | None
    "plane.utils.shared_pages.documents_section",
    "plane.utils.portal_budget.budget_section",
    "plane.utils.portal_invoices.invoices_section",
    "plane.utils.portal_proposals.proposals_section",
    "plane.utils.portal_reports.client_reports_section",
]
INVOICE_SOURCES = [  # InvoiceSource classes
    "plane.utils.invoice_sources.Hours",
    "plane.utils.invoice_sources.FixedPrice",
    "plane.utils.payment_plans.PlanParts",
    "plane.utils.invoice_sources.Month",
    "plane.utils.invoice_sources.Expenses",
]
PERIOD_CLOSE_CHECKS = [  # fn(period) -> bool: whether this month of a retainer may close
    "plane.utils.time_approval.month_is_approved",
    "plane.utils.invoice_closing.fee_is_invoiced",
]

RESTORES = [  # Restore classes: how a deleted record comes back. Whatever deletes it calls ``deleted.put_away``
    "plane.utils.restores.RestoreClient",
    "plane.utils.restores.RestoreContact",
    "plane.utils.restores.RestoreDeal",
    "plane.utils.restores.RestoreProposal",
    "plane.utils.restores.RestoreBudget",
    "plane.utils.restores.RestoreExpense",
    "plane.utils.restores.RestoreBooking",
]

# fn(entries, user) -> dict[entry id, plane.utils.time_locks.Lock]: what keeps time as it is, such as an invoice
TIME_LOCKS = ["plane.utils.invoiced_time.invoiced_locks"]

PERSON_DATA = [  # PersonData classes: what's kept about people outside the team
    "plane.utils.person_data.ContactData",
    "plane.utils.person_data.RequestData",
    "plane.utils.person_data.CommentData",
    "plane.utils.person_data.DecisionData",
    "plane.utils.person_data.FileData",
    "plane.utils.person_data.ReportData",
    "plane.utils.client_reports.ClientReportData",
    "plane.utils.person_data.DocumentData",
    "plane.utils.person_data.InvoiceData",
    "plane.utils.person_data.TraceData",
    "plane.utils.proposal_data.ProposalData",
]
FINISH_CHECKS = [  # FinishCheck classes: what's still open when a budget is finished
    "plane.utils.finishing.RunningTimers",
    "plane.utils.time_approval.HoursToApprove",
    "plane.utils.finishing.ExpensesToBill",
    "plane.utils.finishing.MoneyToInvoice",
    "plane.utils.planning.budgets.LineBookings",
]


def load(paths):
    return [import_string(path) for path in paths]
