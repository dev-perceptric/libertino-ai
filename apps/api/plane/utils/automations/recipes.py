# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Ready-made rules, as the page shows them. Each part of the product brings its own."""

# Module imports
from plane.utils.automations.access import sees_money, visible_automations
from plane.utils.automations.content import actions_for
from plane.utils.automations.parts import Offer, recipes


def is_offered(recipe, offer, with_money):
    """Whether everything the recipe uses is on in this workspace."""
    about = offer.about(recipe.trigger)
    if about is None or not set(recipe.modules) <= offer.modules:
        return False
    known = offer.triggers.get(recipe.trigger["key"])
    if known and known.is_money and not with_money:
        return False
    return all(action["do"] in actions_for(recipe.trigger, about, offer) for action in recipe.actions)


def recipes_data(user, slug, project_id=None):
    offer, with_money = Offer(slug), sees_money(user, slug)
    rules = visible_automations(user, slug)
    if project_id:
        rules = rules.filter(is_everywhere=True) | rules.filter(project_ids__contains=[project_id])
    used = set(rules.exclude(recipe="").order_by().values_list("recipe", flat=True).distinct())
    return [
        {
            "key": recipe.key,
            "about": offer.about(recipe.trigger).key,
            "is_used": recipe.key in used,
            "trigger": recipe.trigger,
            "conditions": recipe.conditions,
            "actions": recipe.actions,
            "blanks": [{"key": key, "paths": paths} for key, paths in recipe.blanks.items()],
        }
        for recipe in recipes()
        if is_offered(recipe, offer, with_money)
    ]
