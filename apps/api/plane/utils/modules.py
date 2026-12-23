# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Which modules a workspace uses."""

MODULES = (
    "projects",
    "clients",
    "time",
    "budgets",
    "billing",
    "sales",
    "planning",
    "time_off",
    "reports",
    "automations",
    "ai",
)


def modules_on(slug):
    """Every module is on until workspaces can switch them."""
    return set(MODULES)


def module_on(slug, key):
    return key in modules_on(slug)


class NeedsModule:
    """Put this before ``BaseAPIView`` and set ``module``."""

    module = ""
