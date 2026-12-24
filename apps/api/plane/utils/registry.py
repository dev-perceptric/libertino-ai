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
    "plane.utils.closing.ClientDeals",
]
TEMPLATE_PARTS = ["plane.utils.milestones.MilestoneTemplatePart"]  # TemplatePart classes
PORTAL_SECTIONS = [  # fn(companies, contacts) -> str | None
    "plane.utils.shared_pages.documents_section",
    "plane.utils.portal_budget.budget_section",
]
# fn(period) -> bool: whether this month of a retainer may close
PERIOD_CLOSE_CHECKS = ["plane.utils.time_approval.month_is_approved"]

# fn(entries, user) -> dict[entry id, plane.utils.time_locks.Lock]: what keeps time as it is, such as an invoice
TIME_LOCKS = []

PERSON_DATA = [  # PersonData classes: what's kept about people outside the team
    "plane.utils.person_data.ContactData",
    "plane.utils.person_data.RequestData",
    "plane.utils.person_data.CommentData",
    "plane.utils.person_data.DecisionData",
    "plane.utils.person_data.FileData",
    "plane.utils.person_data.ReportData",
    "plane.utils.person_data.DocumentData",
    "plane.utils.person_data.TraceData",
]


def load(paths):
    return [import_string(path) for path in paths]
