# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""How features plug into the shared parts. Each list holds dotted paths, loaded when they're used."""

# Django imports
from django.utils.module_loading import import_string

APPROVAL_KINDS = ["plane.utils.time_off.approval.TimeOffApproval"]  # ApprovalKind classes: time-off
EVENT_LISTENERS = []  # fn(event: dict) -> None: automations
ABSENCES = ["plane.utils.time_off.away.absences"]  # see working_time: time-off
CLOSE_CHECKS = []  # CloseCheck classes: projects-a, planning, later money tracks
TEMPLATE_PARTS = []  # TemplatePart classes: projects-b
PORTAL_SECTIONS = []  # fn(companies, contacts) -> str | None: projects-b


def load(paths):
    return [import_string(path) for path in paths]
