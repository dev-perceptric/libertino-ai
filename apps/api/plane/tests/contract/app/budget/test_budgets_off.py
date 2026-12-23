# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""While Budgets is turned off its pages are closed, and time works without it."""

import pytest

from plane.db.models import TimeEntry
from plane.utils.modules import turn_off, turn_on

pytestmark = [pytest.mark.contract, pytest.mark.django_db]


@pytest.fixture
def web(make_project):
    return make_project("WEB")


@pytest.fixture
def bakery(make_client, web):
    return make_client("Bakery", web)


@pytest.fixture
def budget(admin, web, bakery):
    lines = [{"name": "Design", "billing": "hours", "quantity": "40", "price": "100"}]
    return admin.make_budget(project_id=str(web.id), lines=lines)


def test_its_pages_are_closed(ws, admin, web, bakery, budget, make_item):
    item = make_item(web, bakery)
    paths = [
        "budgets/",
        f"budgets/{budget['id']}/",
        f"budgets/{budget['id']}/time/",
        "kinds-of-work/",
        "rate-cards/",
        f"projects/{web.id}/issues/{item.id}/line/",
    ]
    assert [admin.call("get", path).status_code for path in paths] == [200] * len(paths)
    turn_off(ws, "budgets")
    assert [admin.call("get", path).status_code for path in paths] == [404] * len(paths)
    assert admin.call("post", "budgets/", {"name": "More", "client_id": str(bakery.id)}).status_code == 404


def test_time_is_logged_without_a_line(ws, admin, web, bakery, budget, make_item):
    item = make_item(web, bakery)
    on_line = admin.logged(item)
    assert on_line["budget_name"] == "Website"
    turn_off(ws, "budgets")
    without = admin.logged(item, service_id=on_line["service_id"])
    fields = ("service_id", "line_name", "budget_id", "budget_name")
    assert [without[field] for field in fields] == [None] * 4
    # An older entry keeps its line for when Budgets comes back, and a change doesn't touch it
    entries = admin.ok("patch", f"time/entries/{on_line['id']}/", {"minutes": 90, "service_id": None})["entries"]
    assert {entry["budget_name"] for entry in entries} == {None}
    assert str(TimeEntry.objects.get(pk=on_line["id"]).service_id) == on_line["service_id"]
    turn_on(ws, "budgets")
    assert admin.budget(budget)["lines"][0]["worked_minutes"] == 90
