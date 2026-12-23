# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""How features plug into each other. Entries are dotted paths, loaded when they're used."""

# Django imports
from django.utils.module_loading import import_string

APPROVAL_KINDS = []
EVENT_LISTENERS = []
ABSENCES = []
CLOSE_CHECKS = []
TEMPLATE_PARTS = [
    "plane.utils.milestones.MilestoneTemplatePart",
]
PORTAL_SECTIONS = [
    "plane.utils.shared_pages.documents_section",
]


def load(paths):
    return [import_string(path) for path in paths]
