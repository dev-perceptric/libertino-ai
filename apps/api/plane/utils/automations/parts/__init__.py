# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Everything rules can be about. Each module describes its own records in one file."""

# Module imports
from plane.utils.modules import modules_on
from plane.utils.registry import load

PARTS = [
    "plane.utils.automations.parts.work_items",
    "plane.utils.automations.parts.requests",
    "plane.utils.automations.parts.projects",
    "plane.utils.automations.parts.clients",
    "plane.utils.automations.parts.time",
]


def _load():
    return [import_part(path) for path in PARTS]


def import_part(path):
    module, _, name = path.rpartition(".")
    if name[:1].isupper():
        return load([path])[0]
    return __import__(path, fromlist=[name])


def all_abouts():
    """Every kind of record, also of modules that are off."""
    return {about.key: about for part in _load() for about in part.abouts}


def all_triggers():
    return {trigger.key: trigger for part in _load() for trigger in part.triggers}


def abouts(slug):
    """The kinds of records of the modules this workspace uses."""
    modules = modules_on(slug)
    return {key: about for key, about in all_abouts().items() if about.module in modules}


def triggers(slug):
    offered = abouts(slug)
    return {key: trigger for key, trigger in all_triggers().items() if trigger.about in offered}


def listening(record_type, verb, slug=None):
    """The triggers that wait for this kind of event."""
    known = triggers(slug) if slug else all_triggers()
    return [trigger for trigger in known.values() if (record_type, verb) in trigger.listens]


def recipes():
    return [recipe for part in _load() for recipe in part.recipes]
