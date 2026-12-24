# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Which parts of the app a workspace uses.

Turning a module off hides it and keeps its data. Views of a module put ``NeedsModule`` first and
name it in ``module``; everything else asks ``module_on``.
"""

# Django imports
from django.db import transaction

# Third party imports
from rest_framework.exceptions import NotFound

# Module imports
from plane.db.models import Timer, WorkspaceModule

# In the order of the menu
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
# The ones this build has. Only these can be switched on the settings page
AVAILABLE = (
    "projects",
    "clients",
    "time",
    "planning",
    "time_off",
    "budgets",
    "billing",
    "sales",
    "reports",
    "automations",
    "ai",
)
# What counts while a workspace hasn't chosen
ON_BY_DEFAULT = frozenset({"projects", "clients", "time"})
NEEDS = {"billing": "budgets", "sales": "budgets"}


def needed_by(key):
    return [module for module in MODULES if NEEDS.get(module) == key]


def _switches(slug):
    """Every module with its own switch, before looking at what it needs."""
    chosen = dict(WorkspaceModule.objects.filter(workspace__slug=slug).values_list("module", "is_on"))
    return {key: key == "projects" or chosen.get(key, key in ON_BY_DEFAULT) for key in MODULES}


def modules_on(slug: str) -> set[str]:
    switches = _switches(slug)
    return {key for key, is_on in switches.items() if is_on and (key not in NEEDS or switches[NEEDS[key]])}


def module_on(slug: str, key: str) -> bool:
    if key not in MODULES:
        raise KeyError(key)
    return key in modules_on(slug)


def _save(workspace, keys, is_on):
    """Set these switches and return the ones that weren't set that way yet."""
    switches = _switches(workspace.slug)
    changed = {key for key in keys if switches[key] is not is_on}
    for key in changed:
        WorkspaceModule.objects.update_or_create(workspace=workspace, module=key, defaults={"is_on": is_on})
    return changed


def turn_on(workspace, *keys: str) -> set[str]:
    """Turn modules on, together with what they need. Returns the ones that changed."""
    wanted = {*keys, *(NEEDS[key] for key in keys if key in NEEDS)}
    with transaction.atomic():
        return _save(workspace, wanted, True)


def turn_off(workspace, key: str) -> set[str]:
    """Turn a module off, together with what needs it. Returns the ones that changed."""
    if key == "projects":
        raise ValueError("Projects can't be turned off.")
    with transaction.atomic():
        changed = _save(workspace, [key, *needed_by(key)], False)
        if "time" in changed:
            _pause_timers(workspace)
    return changed


def _pause_timers(workspace):
    """A timer keeps the time it has. It would run on unseen otherwise, for as long as Time is off."""
    timers = list(Timer.objects.select_for_update().filter(workspace=workspace, running_since__isnull=False))
    for timer in timers:
        timer.seconds, timer.running_since = timer.total_seconds, None
    Timer.objects.bulk_update(timers, ["seconds", "running_since"], batch_size=500)


def module_is_off() -> NotFound:
    """The error to raise when something belongs to a module that is off."""
    return NotFound({"error": "This part is turned off in this workspace."})


class NeedsModule:
    """Put this before ``BaseAPIView`` and set ``module``. While it's off, the view answers 404."""

    module: str

    def initial(self, request, *args, **kwargs):
        super().initial(request, *args, **kwargs)
        if not module_on(kwargs["slug"], self.module):
            raise module_is_off()
