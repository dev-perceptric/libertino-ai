# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""The templates every workspace starts with. Their texts are in seeds/project_templates, one file per language."""

# Python imports
import json
from functools import cache
from pathlib import Path

# Django imports
from django.conf import settings
from django.db import transaction

# Module imports
from plane.db.models import ProjectTemplate, Workspace
from plane.db.models.repeating_work import COPIES
from plane.utils.project_templates import project_icon

FOLDER = Path(settings.BASE_DIR) / "seeds" / "project_templates"
STARTERS = ("website", "monthly_content", "brand_identity")

ICONS = {"website": "language", "monthly_content": "newspaper", "brand_identity": "palette"}

# Work items per module: (work item, role, first day, last day). Day 1 is the start of the project
PLANS = {
    "website": {
        "discovery": [
            ("kickoff", "lead", None, 1),
            ("sitemap", "lead", 3, 7),
            ("texts", "copywriter", 5, 16),
        ],
        "design": [
            ("first_design", "designer", 8, 17),
            ("changes", "designer", 18, 23),
        ],
        "build": [
            ("build", "developer", 22, 37),
            ("test", "developer", 38, 42),
        ],
        "launch": [
            ("checklist", "lead", None, 43),
            ("live", "developer", None, 45),
        ],
    },
    "monthly_content": {
        "plan": [("plan", "lead", 1, 3)],
        "produce": [
            ("posts", "writer", 4, 10),
            ("visuals", "designer", 8, 14),
            ("review", "lead", None, 15),
        ],
        "publish": [
            ("schedule", "writer", 18, 19),
            ("report", "lead", None, 29),
        ],
    },
    "brand_identity": {
        "research": [
            ("workshop", "strategist", None, 2),
            ("competitors", "strategist", 3, 8),
        ],
        "concept": [
            ("moodboards", "designer", 9, 14),
            ("concepts", "designer", 15, 25),
            ("direction", "lead", None, 28),
        ],
        "delivery": [
            ("logo", "designer", 29, 38),
            ("colors", "designer", 32, 40),
            ("guide", "designer", 41, 50),
            ("handover", "lead", None, 52),
        ],
    },
}
ROLES = {
    "website": ("lead", "designer", "developer", "copywriter"),
    "monthly_content": ("lead", "writer", "designer"),
    "brand_identity": ("lead", "designer", "strategist"),
}
SUB_ITEMS = {"first_design": ("homepage", "other_pages", "phone")}
# (work item, the one it waits for)
WAITS = {"website": [("changes", "first_design"), ("live", "test")]}
# (work item, day of the month, first possible day, days until it's due)
REPEATS = {"monthly_content": [("plan", 1, 2, 2), ("report", 31, 40, 3)]}


@cache
def _texts(language):
    # The name comes from a person's settings, so it's looked up instead of put into a path
    files = {path.stem: path for path in FOLDER.glob("*.json")}
    return json.loads(files.get(language, files["en"]).read_text(encoding="utf-8"))


def starter_text(key, language):
    texts = _texts(language)[key]
    return {"name": texts["name"], "description": texts["description"]}


def _checklist(lines):
    rows = "".join(
        '<li data-type="taskItem" data-checked="false"><label><input type="checkbox"><span></span></label>'
        f"<div><p>{line}</p></div></li>"
        for line in lines
    )
    return f'<ul data-type="taskList">{rows}</ul>'


def _distance(day):
    return day - 1 if day else None


def starter_content(key, language):
    """The content of a starter, in the same shape as a saved project."""
    everyone, texts = _texts(language)["roles"], _texts(language)[key]
    roles = {role: f"r{number}" for number, role in enumerate(ROLES[key], 1)}
    modules, items = [], []

    def add(name, module, role, first, last, parent=None):
        items.append(
            {
                "id": name,
                "parent": parent,
                "name": texts["work_items"][name],
                "text": _checklist(texts["checklist"]) if name == "checklist" else "<p></p>",
                "priority": "none",
                "state": None,
                "start": _distance(first),
                "due": _distance(last),
                "roles": [roles[role]],
                "labels": [],
                "modules": [module],
                "estimate": None,
                "links": [],
            }
        )

    for module, rows in PLANS[key].items():
        module_id = f"module-{module}"
        days = [day for _, _, first, last in rows for day in (first, last) if day]
        modules.append(
            {
                "id": module_id,
                "name": texts["modules"][module],
                "description": "",
                "start": _distance(min(days)),
                "due": _distance(max(days)),
                "lead": None,
                "members": [],
                "logo_props": {},
            }
        )
        for name, role, first, last in rows:
            add(name, module_id, role, first, last)
            for sub_item in SUB_ITEMS.get(name, ()):
                add(sub_item, module_id, role, first, last, parent=name)
    return {
        "version": 1,
        "lead": roles["lead"],
        "settings": {"logo_props": project_icon(ICONS[key])},
        "states": [],
        "labels": [],
        "modules": modules,
        "work_items": items,
        "relations": [{"item": item, "other": other, "type": "blocked_by"} for item, other in WAITS.get(key, [])],
        "pages": [],
        "views": [],
        "repeating_work": [
            {
                "item": item,
                "unit": "month",
                "every": 1,
                "weekdays": [],
                "month_day": month_day,
                "first": _distance(first),
                "lasts": None,
                "waits_for_last": False,
                "copies": list(COPIES),
                "due_after": due_after,
            }
            for item, month_day, first, due_after in REPEATS.get(key, [])
        ],
        "parts": {},
        "roles": [{"id": roles[role], "name": everyone[role]} for role in ROLES[key]],
    }


def add_starters(workspace):
    """Give a workspace the starters it never had. They can be archived but never deleted, so none comes back."""

    def missing():
        known = set(
            ProjectTemplate.all_objects.filter(workspace=workspace)
            .exclude(starter="")
            .values_list("starter", flat=True)
        )
        return [key for key in STARTERS if key not in known]

    if not missing():
        return
    with transaction.atomic():
        # Two people can open the list for the first time together
        Workspace.objects.select_for_update(no_key=True).get(pk=workspace.pk)
        # In bulk, because they're nobody's own
        ProjectTemplate.objects.bulk_create([ProjectTemplate(workspace=workspace, starter=key) for key in missing()])
