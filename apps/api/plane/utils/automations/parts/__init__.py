# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Everything rules can be about. Each module describes its own records in one file."""

# Python imports
from importlib import import_module

# Django imports
from django.utils.module_loading import import_string

# Module imports
from plane.utils.modules import modules_on

# A module with ``abouts``, ``triggers`` and ``recipes``
PARTS = [
    "plane.utils.automations.parts.work_items",
    "plane.utils.automations.parts.requests",
    "plane.utils.automations.parts.projects",
    "plane.utils.automations.parts.clients",
    "plane.utils.automations.parts.time",
    "plane.utils.automations.parts.time_weeks",
    "plane.utils.automations.parts.deals",
    "plane.utils.automations.parts.proposals",
    "plane.utils.automations.parts.invoices",
    "plane.utils.automations.parts.budgets",
]
# The trigger that isn't about a record: a day and a time
CLOCK = "clock"


def _load(path):
    return import_module(path) if path.rpartition(".")[2].islower() else import_string(path)


def _parts():
    return [_load(path) for path in PARTS]


class Offer:
    """What rules can use in one workspace: only the records of modules that are on."""

    def __init__(self, slug):
        self.modules = modules = modules_on(slug)
        self.abouts = {about.key: about for part in _parts() for about in part.abouts if about.module in modules}
        self.triggers = {
            trigger.key: trigger for part in _parts() for trigger in part.triggers if trigger.about in self.abouts
        }

    def about(self, trigger):
        """The kind of record a rule with this trigger is about. None for a clock on its own."""
        if trigger.get("key") == CLOCK:
            return self.abouts.get((trigger.get("each") or {}).get("about"))
        known = self.triggers.get(trigger.get("key"))
        return self.abouts[known.about] if known else None

    def actions(self, about):
        """What a rule can do with this kind of record. Clients get nothing while their portal is off."""
        return tuple(key for key in about.actions if key != "email_client" or "clients" in self.modules)


def abouts(slug):
    return Offer(slug).abouts


def triggers(slug):
    return Offer(slug).triggers


def all_abouts():
    """Also those of modules that are off."""
    return [about for part in _parts() for about in part.abouts]


def all_triggers():
    """Also those of modules that are off."""
    return [trigger for part in _parts() for trigger in part.triggers]


def money_triggers():
    """The keys of triggers that give an amount away by themselves."""
    return {trigger.key for trigger in all_triggers() if trigger.is_money}


def listening(record_type, verb):
    """The triggers that wait for this kind of event."""
    return [trigger for trigger in all_triggers() if (record_type, verb) in trigger.listens]


def recipes():
    return [recipe for part in _parts() for recipe in part.recipes]
