"""Throwaway: real answers for the report."""

import json

import pytest

from plane.db.models import AutomationRun
from plane.tests.contract.app.automations.helpers import only, tell, when
from plane.tests.contract.app.budget.test_budget_rules import (  # noqa: F401
    DESIGN, FINISH, LOW, NEARLY, _rules_on, body_of, later, line_of, live_events, told, website,
)

pytestmark = [pytest.mark.contract, pytest.mark.django_db]


def show(name, data):
    print("EX", name, json.dumps(data, default=str))


def test_examples(admin, person, ws, web, website, costs, worked, told, later):
    ada = person(projects=[web], money="own", name="Ada")
    costs(ada, 85)
    options = admin.ok("get", "automations/options/")
    show("option_keys", list(options))
    for row in options["triggers"]:
        if row["key"].startswith("budget."):
            show("trigger", row)
    show("rest", {k: v for k, v in options.items() if k != "triggers"})
    for row in admin.ok("get", "automation-recipes/")["recipes"]:
        if row["key"].startswith("budget"):
            show("recipe", row)
    show("missing", admin.ok("post", "automations/", body_of({"key": "budget.margin"}, [FINISH]))["missing"])
    saved = admin.ok("post", "automations/", body_of(LOW, [tell("workspace_admins", ada.user, text="{name}: {margin}"), FINISH], state="on"))
    show("saved", saved)
    show("refused", admin.call("post", "automations/", body_of({"key": "budget.percent", "percent": 0}, [FINISH])).data)
    show("refused_step", admin.call("post", "automations/", body_of({"key": "budget.finished"}, [FINISH])).data)
    show("refused_money", person(projects=[web], project_role=20).call("post", "automations/", body_of(NEARLY, [FINISH], web)).data)
    worked(line_of(website), 10, ada)
    show("try", admin.ok("post", f"automations/{saved['id']}/test/", {"record_id": website["id"]}))
    show("records", admin.ok("get", f"automations/{saved['id']}/test/"))
    later("2026-12-15T10:05")
    show("runs", admin.ok("get", f"automations/{saved['id']}/runs/"))
    show("on_record", admin.ok("get", f"automation-runs/?record_type=budget&record_id={website['id']}"))
    show("matches", admin.ok("post", "automations/matches/", {"about": "budget", "as": "each", "is_everywhere": True, "conditions": only(when("budget_state", "is", ["finished"]))}))
