# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Making and changing rules. Every change is one new version, so it's clear who changed what and when."""

# Django imports
from django.db import transaction

# Third party imports
from rest_framework.exceptions import PermissionDenied

# Module imports
from plane.db.models import Automation, AutomationState, AutomationVersion
from plane.utils.activity import Change, record_activity
from plane.utils.automations.access import Editor
from plane.utils.automations.content import CONTENT_FIELDS, clean_content, content_of, missing_parts, problems
from plane.utils.automations.errors import RuleError
from plane.utils.automations.marks import look_again, seed
from plane.utils.automations.parts import Offer, recipes
from plane.utils.client_portal import person_name

# How the history names the fields of a rule
NAMES = {
    "name": "name",
    "is_everywhere": "where",
    "project_ids": "where",
    "trigger": "when",
    "conditions": "if",
    "actions": "then",
}


def write_version(automation, changed, user, *, was=None):
    """Keep what the rule says now. ``was`` is its state before, None for a new one. Without a user it paused itself."""
    AutomationVersion.objects.create(
        automation=automation,
        number=automation.version,
        content=content_of(automation),
        changed=changed,
        made_by=user,
    )
    if was is None:
        record_activity(automation, "created", actor=user)
        return
    # Only what changed. What a rule says can name people and projects that others can't open
    changes = [Change(name, None, None) for name in changed if name not in ("on", "off")]
    if was != automation.state:
        changes.append(Change("state", was, str(automation.state)))
    record_activity(automation, "updated", actor=user, changes=changes)


def locked(automation):
    """The rule as it is now. Whoever else wants to change it waits."""
    rules = Automation.objects.select_for_update(of=("self",)).select_related("workspace", "owner__avatar_asset")
    return rules.get(pk=automation.pk)


def _fill(automation, content):
    for field, value in content.items():
        setattr(automation, field, value)
    automation.trigger_key = automation.trigger.get("key") or ""


def _read_state(data):
    state = data.get("state")
    if state not in (None, AutomationState.ON, AutomationState.OFF):
        raise RuleError("Turn the rule on or off.")
    return state


def _read_recipe(data):
    """The ready-made rule it's made from."""
    key = data.get("recipe") or ""
    if key and key not in [recipe.key for recipe in recipes()]:
        raise RuleError("We can't find this ready-made rule. Pick another one.")
    return key


def check_complete(automation):
    """A rule only runs when nothing is missing and its owner can do all of it."""
    offer = Offer(automation.workspace.slug)
    if problem := problems([automation], offer)[automation.id]:
        raise RuleError(
            "This rule needs an owner who can do everything it does. Take it over to turn it on.",
            owner_problem=problem,
        )
    if missing := missing_parts(automation, offer):
        raise RuleError("Something is still missing. Fill it in to turn the rule on.", missing=missing)


def _turn_on(automation):
    automation.state = AutomationState.ON
    automation.pause_reason, automation.pause_detail, automation.failures = "", {}, 0


@transaction.atomic
def create(data, user, workspace):
    """A new rule of this person. Off, unless ``state`` says "on"."""
    state = _read_state(data)
    automation = Automation(workspace=workspace, owner=user, recipe=_read_recipe(data), version=1)
    _fill(automation, clean_content(data, user, workspace))
    if state == AutomationState.ON:
        check_complete(automation)
        _turn_on(automation)
    automation.save()
    write_version(automation, ["on"] if state == AutomationState.ON else [], user)
    automation.left_alone = seed(automation) if state == AutomationState.ON else 0
    return automation


@transaction.atomic
def change(automation, data, user):
    """Change what a rule says, who owns it, or whether it's on. ``data`` holds only what changes."""
    automation = locked(automation)
    editor = Editor(user, automation.workspace.slug)
    sent = {field: data[field] for field in CONTENT_FIELDS if field in data}
    take_over, state = data.get("take_over") is True, _read_state(data)
    allowed = editor.can_edit(automation) if sent or take_over else editor.can_switch(automation)
    if not allowed:
        raise PermissionDenied({"error": "You can't change this rule."})

    changed = _change_content(automation, sent, data.get("version"), user) if sent else []
    # Whoever says what a rule does answers for it. A new name says nothing new
    if (take_over or set(changed) - {"name"}) and automation.owner_id != user.id:
        automation.owner = user
        changed.append("owner")
    was = automation.state
    was_on = was == AutomationState.ON
    if state == AutomationState.OFF and automation.state != AutomationState.OFF:
        automation.state, automation.pause_reason, automation.pause_detail = AutomationState.OFF, "", {}
        changed.append("off")
    is_on = state == AutomationState.ON or (was_on and automation.state == AutomationState.ON)
    if is_on and (not was_on or changed):
        check_complete(automation)
    if is_on and not was_on:
        _turn_on(automation)
        changed.append("on")
    automation.left_alone = 0
    if changed:
        automation.version += 1
        automation.save()
        write_version(automation, changed, user, was=was)
    if is_on and {"on", "where", "when", "owner"} & set(changed):
        automation.left_alone = seed(automation)
    elif is_on and "if" in changed:
        look_again(automation)
    return automation


def _change_content(automation, sent, version, user):
    if version is None:
        raise RuleError("Send the version you changed, so nobody's work gets lost.")
    if version != automation.version:
        latest = automation.versions.select_related("made_by").first()
        raise RuleError(
            "Someone changed this rule while you were working on it. Open it again to see their changes.",
            status=409,
            changed_by=person_name(latest.made_by) if latest else "",
        )
    before = content_of(automation)
    content = clean_content({**before, **sent}, user, automation.workspace, before=automation)
    _fill(automation, content)
    return list(dict.fromkeys(NAMES[field] for field in CONTENT_FIELDS if content[field] != before[field]))


@transaction.atomic
def delete(automation, user):
    if not Editor(user, automation.workspace.slug).can_edit(automation):
        raise PermissionDenied({"error": "You can't delete this rule."})
    # Its runs and versions stay, and leave with the clean up. Deleting them one by one would take long
    Automation.objects.filter(pk=automation.pk).delete()
    record_activity(automation, "deleted", actor=user)
