# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""How features plug into shared code. Entries are dotted paths, loaded when they are used."""

# Django imports
from django.utils.module_loading import import_string

APPROVAL_KINDS = []  # ApprovalKind classes
EVENT_LISTENERS = []  # fn(event: dict) -> None
ABSENCES = []  # fn(workspace_id, user_ids, first, last) -> dict
CLOSE_CHECKS = [  # CloseCheck classes
    "plane.utils.closing.OpenWork",
    "plane.utils.closing.OpenReviews",
    "plane.utils.closing.WaitingRequests",
    "plane.utils.closing.LoggedHours",
    "plane.utils.closing.OpenTimers",
]
TEMPLATE_PARTS = []  # TemplatePart classes
PORTAL_SECTIONS = []  # fn(companies, contacts) -> str | None


def load(paths):
    return [import_string(path) for path in paths]
