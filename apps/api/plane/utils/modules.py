# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Which modules a workspace uses. For now every module is on."""

# Third party imports
from rest_framework.exceptions import NotFound

KEYS = (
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
    return set(KEYS)


def module_on(slug, key):
    return key in modules_on(slug)


class NeedsModule:
    """Put before ``BaseAPIView``: the endpoint answers 404 while its module is off."""

    module = ""

    def initial(self, request, *args, **kwargs):
        super().initial(request, *args, **kwargs)
        if not module_on(kwargs["slug"], self.module):
            raise NotFound({"error": "This part is turned off in this workspace."})
