# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""How features plug into the shared parts. Each list holds dotted paths, loaded when they're used."""

# Django imports
from django.utils.module_loading import import_string

APPROVAL_KINDS = ["plane.utils.time_off.approval.TimeOffApproval"]  # ApprovalKind classes
EVENT_LISTENERS = ["plane.utils.automations.engine.on_event"]  # fn(event: dict) -> None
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
    "plane.utils.budget_closing.OpenBudgets",
]
TEMPLATE_PARTS = ["plane.utils.milestones.MilestoneTemplatePart"]  # TemplatePart classes
PORTAL_SECTIONS = [  # fn(companies, contacts) -> str | None
    "plane.utils.shared_pages.documents_section",
    "plane.utils.portal_budget.budget_section",
]
PERIOD_CLOSE_CHECKS = []  # fn(period) -> bool: whether this month of a retainer may close
FINISH_CHECKS = [  # FinishCheck classes: what's still open when a budget is finished
    "plane.utils.finishing.RunningTimers",
    "plane.utils.finishing.ExpensesToBill",
]
INVOICED = []  # Classes with lines(ids) and expenses(ids), see plane.utils.invoiced


def load(paths):
    return [import_string(path) for path in paths]
