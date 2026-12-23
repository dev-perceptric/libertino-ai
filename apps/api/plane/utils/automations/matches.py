# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""The records a rule goes through."""

# Module imports
from plane.utils.automations.conditions import matching_q

# A rule on the clock never does more than this at once
MAX_RECORDS = 500


def matching(about, groups, ctx, *, is_everywhere, project_ids):
    """What the owner can open, where the rule works, that every group of conditions is true for."""
    rows = ctx.rows(about)
    if not is_everywhere:
        rows = about.in_projects(rows, project_ids)
    for group in groups:
        if group:
            rows = rows.filter(matching_q(group, about, ctx))
    return rows
