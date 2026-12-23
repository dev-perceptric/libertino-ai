# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Which modules a workspace has on. Stand-in: every module is on. The real file comes with the shared parts."""

# Django imports
from django.http import Http404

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


def modules_on(slug) -> set[str]:
    return set(MODULES)


def module_on(slug, key) -> bool:
    return key in modules_on(slug)


class NeedsModule:
    """Put it before ``BaseAPIView`` and set ``module``. The endpoints answer 404 while the module is off."""

    module = ""

    def initial(self, request, *args, **kwargs):
        super().initial(request, *args, **kwargs)
        if not module_on(kwargs["slug"], self.module):
            raise Http404
