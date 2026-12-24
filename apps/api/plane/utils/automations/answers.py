# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""How rules and runs look in the answers of the API."""

# Django imports
from django.db.models import OuterRef, Q, Subquery

# Module imports
from plane.db.models import AutomationRun
from plane.utils.automations import content, words
from plane.utils.automations.access import sees_money
from plane.utils.automations.conditions import ops_for
from plane.utils.automations.parts import CLOCK, Offer, all_abouts
from plane.utils.client_portal import person_name
from plane.utils.money import Money

LAST_VERSIONS = 50


def person_data(user):
    if user is None:
        return None
    return {"id": str(user.id), "name": person_name(user), "avatar_url": user.avatar_url}


def visible_runs(editor):
    """Runs for records in projects this person is on. Without a project, those for records they can open."""
    private = [about for about in all_abouts() if not about.has_project]
    # Some of those have a project, and that isn't what decides who can open them
    is_private = Q(record_type__in=[about.key for about in private])
    runs = AutomationRun.objects.filter(Q(project_id__isnull=True) | Q(project_id__in=editor.open_ids) | is_private)
    if editor.is_admin:
        return runs
    for about in private:
        if about.key not in editor.private_rows:
            editor.private_rows[about.key] = about.rows(editor.user, editor.slug)
        rows = editor.private_rows[about.key].order_by().values("pk")
        runs = runs.filter(~Q(record_type=about.key) | Q(record_id__in=rows))
    return runs


def last_runs(automations, editor):
    """``{rule id: its newest run}``"""
    newest = visible_runs(editor).filter(automation=OuterRef("pk"), parent__isnull=True).order_by("-created_at")
    ids = automations.annotate(last_run=Subquery(newest.values("id")[:1])).values_list("last_run", flat=True)
    return {run.automation_id: run for run in AutomationRun.objects.filter(id__in=[pk for pk in ids if pk])}


def rule_data(automation, editor, last_run=None):
    open_ids = [pk for pk in automation.project_ids if pk in editor.open_ids]
    return {
        "id": str(automation.id),
        "name": automation.name,
        "state": automation.state,
        "pause_reason": automation.pause_reason,
        "pause_detail": automation.pause_detail,
        "owner": person_data(automation.owner),
        "is_everywhere": automation.is_everywhere,
        "project_ids": open_ids,
        # Counted, never named
        "hidden_projects": len(set(automation.project_ids) & editor.closed_ids),
        "trigger": automation.trigger,
        "conditions": automation.conditions,
        "actions": automation.actions,
        "recipe": automation.recipe,
        "version": automation.version,
        "can_edit": editor.can_edit(automation),
        "can_switch": editor.can_switch(automation),
        "last_run": {"state": last_run.state, "at": last_run.created_at} if last_run else None,
    }


def full_rule_data(automation, editor, last_run=None):
    """One rule with everything its page needs."""
    versions = automation.versions.select_related("made_by__avatar_asset")[:LAST_VERSIONS]
    return {
        **rule_data(automation, editor, last_run),
        "names": content.names_for([automation], editor.user, editor.slug),
        "missing": content.missing_parts(automation),
        "warnings": content.warnings(automation),
        "left_alone": getattr(automation, "left_alone", 0),
        "versions": [
            {
                "number": version.number,
                "changed": version.changed,
                "made_by": person_data(version.made_by),
                "created_at": version.created_at,
            }
            for version in versions
        ],
    }


def options_data(user, slug):
    """Everything the builder can offer in this workspace."""
    offer = Offer(slug)
    with_money, can_finish = sees_money(user, slug), Money(user, slug).sees_some

    def about_data(trigger, about, key):
        known = [word for word in words.words_for(about, key) if with_money or not word.is_money]
        fields = [field for field in content.fields_for(trigger, about).values() if with_money or not field.is_money]
        # A list on the clock has no event, so nothing changed "from" something
        has_event = bool(key in offer.triggers and offer.triggers[key].listens)
        shared = ("link", "today") if about else ("today",)
        return {
            "actions": [
                action
                for action in content.actions_for(trigger, about, offer)
                if can_finish or action != "finish_budget"
            ],
            "roles": list(content.roles_for(trigger, about)),
            "words": [{"key": word.key, "for_client": word.for_client} for word in known]
            + [{"key": word, "for_client": True} for word in shared],
            "fields": [
                {
                    "key": field.key,
                    "kind": field.kind,
                    "of": field.of,
                    "choices": list(field.choices),
                    "can_change": field.can_change and has_event,
                    "one_project": field.one_project,
                    "ops": [op for op in ops_for(field) if has_event or not op.startswith("changed")],
                }
                for field in fields
            ],
        }

    return {
        "triggers": [
            {
                "key": trigger.key,
                "about": trigger.about,
                "needs": list(trigger.needs),
                "watches": list(trigger.watches),
                "has_bulk": bool(trigger.listens),
                **about_data({"key": trigger.key}, offer.abouts[trigger.about], trigger.key),
            }
            for trigger in offer.triggers.values()
            if with_money or not trigger.is_money
        ]
        + [
            {
                "key": CLOCK,
                "about": None,
                "needs": ["clock"],
                "watches": [],
                "has_bulk": False,
                **about_data({"key": CLOCK}, None, CLOCK),
            }
        ],
        "lists": [
            {"about": about.key, **about_data({"key": CLOCK, "each": {"about": about.key}}, about, CLOCK)}
            for about in offer.abouts.values()
            if about.can_list
        ],
    }
