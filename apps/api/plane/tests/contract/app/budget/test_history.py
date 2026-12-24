# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""The history of a budget and its lines: what's in it, and who reads which part."""

import json
from unittest import mock

import pytest

from plane.bgtasks.budget_task import run_retainers
from plane.bgtasks.event_task import send_to_webhooks
from plane.db.models import RecordActivity, Webhook
from plane.tests.contract.app.budget.conftest import HOUR, Person
from plane.tests.factories import UserFactory, WorkspaceFactory, WorkspaceMemberFactory
from plane.utils.modules import turn_off, turn_on

pytestmark = [pytest.mark.contract, pytest.mark.django_db]

DESIGN = {"name": "Design", "quantity": "40", "price": "100"}


@pytest.fixture
def plan(admin, web, bakery, clock):
    clock("2026-06-10")
    return admin.make_retainer(project_id=str(web.id))


def _url(budget, *path):
    return "/".join(["budgets", budget["id"], *path, ""])


def _history(person, budget):
    return person.ok("get", f"activity/budget/{budget['id']}/")["results"]


def _newest(person, budget):
    """What the last change says, by field."""
    rows = _history(person, budget)
    return {row["field"]: (row["old"], row["new"]) for row in rows if row["event_id"] == rows[0]["event_id"]}


def _change(person, budget, line=0, **fields):
    line = budget["lines"][line]
    return person.call("patch", _url(budget, "lines", line["id"]), {"version": line["version"], **fields})


class TestABudget:
    def test_making_one_is_one_row(self, admin, plan):
        [row] = _history(admin, plan)
        assert (row["verb"], row["field"], row["actor"]["name"]) == ("created", "", "Tess Hill")

    @pytest.mark.parametrize(
        ("data", "changes"),
        [
            ({"name": "Care"}, {"name": ("Care plan", "Care")}),
            ({"note": "Agreed"}, {"note": ("", "Agreed")}),
            ({"po_number": "PO-1", "name": "Care plan"}, {"po_number": ("", "PO-1")}),
            ({"ends_on": "2026-08-31"}, {"ends_on": (None, "2026-08-31")}),
            (
                {"paused_from": "2026-07-01", "paused_until": "2026-07-31"},
                {"paused_from": (None, "2026-07-01"), "paused_until": (None, "2026-07-31")},
            ),
            ({"warn_first": 70, "warn_second": 100}, {"warn_first": (80, 70)}),
            (
                {"client_sees": "hours", "client_sees_notes": True, "tells_client": True},
                {
                    **{"client_sees": ("nothing", "hours"), "client_sees_notes": (False, True)},
                    "tells_client": (False, True),
                },
            ),
        ],
    )
    def test_a_change_with_old_and_new(self, admin, plan, data, changes):
        admin.ok("patch", _url(plan), data)
        assert _newest(admin, plan) == changes
        assert _history(admin, plan)[0]["verb"] == "updated"

    def test_finishing_and_opening_again(self, admin, plan):
        admin.ok("patch", _url(plan), {"state": "finished"})
        assert _history(admin, plan)[0]["verb"] == "closed"
        assert _newest(admin, plan) == {"state": ("active", "finished"), "finished_on": (None, "2026-06-10")}
        admin.ok("patch", _url(plan), {"state": "active"})
        assert _history(admin, plan)[0]["verb"] == "reopened"
        assert _newest(admin, plan) == {"state": ("finished", "active"), "finished_on": ("2026-06-10", None)}

    def test_people_and_clients_have_a_name(self, admin, plan, web, bakery, person, make_client):
        omar = person(projects=[web])
        admin.ok("patch", _url(plan), {"owner_id": str(omar.user.id)})
        assert [value["name"] for value in _newest(admin, plan)["owner"]] == ["Tess Hill", "Omar Diaz"]
        books = make_client("Books", web)
        admin.ok("patch", _url(plan), {"client_id": str(books.id)})
        assert _newest(admin, plan) == {
            "client": ({"id": str(bakery.id), "name": "Bakery"}, {"id": str(books.id), "name": "Books"})
        }
        admin.ok("patch", _url(plan), {"project_id": None})
        assert _newest(admin, plan)["project"] == ({"id": str(web.id), "name": "Project WEB"}, None)

    def test_the_same_again_is_nothing(self, admin, plan):
        admin.ok("patch", _url(plan), {"name": "Care plan", "warn_first": 80})
        assert len(_history(admin, plan)) == 1

    def test_a_month_opened_by_someone_and_one_that_opens_by_itself(self, admin, plan, clock):
        admin.ok("post", _url(plan, "periods"))
        assert _newest(admin, plan) == {"period": (None, {"starts_on": "2026-07-01", "ends_on": "2026-07-31"})}
        clock("2026-09-02")
        run_retainers()
        assert len(admin.budget(plan)["periods"]) == 4
        assert len(_history(admin, plan)) == 2


class TestALine:
    def test_new_terms_say_from_when(self, admin, plan):
        line_id = plan["lines"][0]["id"]
        _change(admin, plan, price="120", name="Design work")
        about = {"id": line_id, "name": "Design work"}
        assert _newest(admin, plan) == {
            "line_name": ({**about, "value": "Design"}, {**about, "value": "Design work"}),
            "line_price": (
                {**about, "value": "100.00", "month": "2026-07-01"},
                {**about, "value": "120.00", "month": "2026-07-01"},
            ),
        }

    def test_from_this_month(self, admin, plan):
        _change(admin, plan, quantity="50", applies_from="current", is_confirmed=True)
        assert _newest(admin, plan)["line_quantity"][1] == {
            **{"id": plan["lines"][0]["id"], "name": "Design", "value": "50.00", "month": "2026-06-01"},
        }

    def test_a_one_off_line_has_no_month(self, admin, web, bakery):
        budget = admin.make_budget([DESIGN], project_id=str(web.id))
        _change(admin, budget, discount="5")
        assert _newest(admin, budget)["line_discount"][1] == {
            **{"id": budget["lines"][0]["id"], "name": "Design", "value": "5.00"}
        }

    def test_adding_closing_and_deleting(self, admin, plan):
        rows = [{**DESIGN, "name": "Copy"}, {**DESIGN, "name": "Photos"}]
        plan = admin.ok("post", _url(plan, "lines"), {"lines": rows})
        added = [row for row in _history(admin, plan) if row["field"] == "line"]
        assert [(row["old"], row["new"]["name"], row["new"]["month"]) for row in added] == [
            (None, "Copy", "2026-07-01"),
            (None, "Photos", "2026-07-01"),
        ]
        assert len({row["event_id"] for row in added}) == 1
        plan = _change(admin, plan, line=1, is_closed=True).data
        copy = plan["lines"][1]["id"]
        about = {"id": copy, "name": "Copy"}
        assert _newest(admin, plan) == {"line_is_closed": ({**about, "value": False}, {**about, "value": True})}
        admin.ok("delete", _url(plan, "lines", copy))
        assert _newest(admin, plan) == {"line": (about, None)}

    def test_sections(self, admin, plan):
        plan = admin.ok("post", _url(plan, "sections"), {"name": "Work"})
        section_id = plan["sections"][0]["id"]
        work, all_work = {"id": section_id, "name": "Work"}, {"id": section_id, "name": "All work"}
        assert _newest(admin, plan) == {"section": (None, work)}
        _change(admin, plan, section_id=section_id)
        assert _newest(admin, plan)["line_section"][1]["value"] == work
        admin.ok("patch", _url(plan, "sections", section_id), {"name": "All work"})
        assert _newest(admin, plan) == {"section": (work, all_work)}
        admin.ok("delete", _url(plan, "sections", section_id))
        assert _newest(admin, plan) == {"section": (all_work, None)}

    def test_dragging_a_line_to_a_section(self, admin, plan):
        plan = admin.ok("post", _url(plan, "sections"), {"name": "Work"})
        work, line = {"id": plan["sections"][0]["id"], "name": "Work"}, plan["lines"][0]
        order = {"sections": [work["id"]], "lines": [{"id": line["id"], "section_id": work["id"]}]}
        admin.ok("post", _url(plan, "order"), order)
        about = {"id": line["id"], "name": "Design"}
        assert _newest(admin, plan) == {"line_section": ({**about, "value": None}, {**about, "value": work})}
        rows = len(_history(admin, plan))
        # The order itself isn't in it
        admin.ok("post", _url(plan, "order"), order)
        assert len(_history(admin, plan)) == rows

    def test_terms_that_are_brought_forward(self, admin, plan):
        plan = _change(admin, plan, price="120").data
        _change(admin, plan, price="120", applies_from="current", is_confirmed=True)
        about = {"id": plan["lines"][0]["id"], "name": "Design", "month": "2026-06-01"}
        assert _newest(admin, plan) == {"line_price": ({**about, "value": "100.00"}, {**about, "value": "120.00"})}

    def test_corrections(self, admin, plan):
        line = plan["lines"][0]
        path = _url(plan, "periods", plan["period"]["id"], "lines", line["id"], "correction")
        about = {"id": line["id"], "name": "Design", "month": "2026-06-01"}
        admin.ok("put", path, {"minutes": 60, "note": "Agreed"})
        assert _newest(admin, plan) == {
            "line_correction": ({**about, "value": None}, {**about, "value": 60}),
            "line_correction_note": ({**about, "value": ""}, {**about, "value": "Agreed"}),
        }
        admin.ok("delete", path)
        assert _newest(admin, plan)["line_correction"] == ({**about, "value": 60}, {**about, "value": None})


def test_a_refused_or_unconfirmed_change_leaves_nothing(admin, plan):
    assert _change(admin, plan, quantity=None).status_code == 400
    assert _change(admin, plan, quantity="50", applies_from="current").status_code == 409
    line = plan["lines"][0]
    path = _url(plan, "lines", line["id"])
    assert admin.call("patch", path, {"version": line["version"] + 1, "price": "1"}).status_code == 409
    assert admin.call("patch", _url(plan), {"name": "New", "warn_second": 10}).status_code == 400
    assert admin.call("patch", _url(plan), {"kind": "one_off"}).status_code == 400
    assert RecordActivity.objects.filter(record_type="budget").count() == 1


class TestWhoReadsIt:
    @pytest.fixture
    def changed(self, admin, plan):
        admin.ok("patch", _url(plan), {"note": "Between us", "po_number": "PO-5566"})
        plan = _change(admin, plan, quantity="51", price="123.45", discount="7.89").data
        path = _url(plan, "periods", plan["period"]["id"], "lines", plan["lines"][0]["id"], "correction")
        return admin.ok("put", path, {"minutes": 77 * HOUR, "note": "On the phone"})

    SECRETS = ("Between us", "PO-5566", "123.45", "7.89", "On the phone", "100.00")

    def test_someone_without_money_reads_no_amount(self, changed, web, person):
        omar = person(projects=[web])
        text = json.dumps(_history(omar, changed), default=str)
        assert not [secret for secret in self.SECRETS if secret in text]
        assert "51.00" in text and str(77 * HOUR) in text
        assert not {"line_price", "line_discount", "note", "po_number"} & {
            row["field"] for row in _history(omar, changed)
        }

    def test_an_owner_reads_the_amounts_of_their_own(self, admin, changed, web, person):
        mia = person(money="own", projects=[web])
        assert "123.45" not in json.dumps(_history(mia, changed), default=str)
        admin.ok("patch", _url(changed), {"owner_id": str(mia.user.id)})
        text = json.dumps(_history(mia, changed), default=str)
        assert all(secret in text for secret in self.SECRETS)

    def test_who_can_open_it(self, ws, admin, plan, web, make_project, person):
        path = f"activity/budget/{plan['id']}/"
        assert person(projects=[web], role=5).call("get", path).status_code == 403
        assert person(projects=[make_project("OTH")]).call("get", path).status_code == 404
        owner = UserFactory()
        other = WorkspaceFactory(name="Southside", slug="southside", owner=owner)
        WorkspaceMemberFactory(workspace=other, member=owner, role=20)
        WorkspaceMemberFactory(workspace=other, member=ws.owner, role=20)
        turn_on(other, "budgets")
        assert Person(owner).call("get", path).status_code == 403
        assert Person(ws.owner, base="/api/workspaces/southside").call("get", path).status_code == 404
        turn_off(ws, "budgets")
        assert admin.call("get", path).status_code in (403, 404)

    def test_webhooks_get_no_money_and_no_note(self, ws, admin, changed, web, django_capture_on_commit_callbacks):
        Webhook.objects.create(workspace=ws, url="https://hooks.example.com/x", records=["budget"])
        with (
            mock.patch("plane.utils.activity.publish_event.delay") as publish,
            django_capture_on_commit_callbacks(execute=True),
        ):
            admin.ok("patch", _url(changed), {"name": "Care", "note": "Between us two", "warn_first": 70})
            _change(admin, changed, price="124.00", quantity="52")
        with mock.patch("plane.bgtasks.event_task.webhook_send_task.delay") as send:
            for call in publish.call_args_list:
                send_to_webhooks(json.loads(json.dumps(call.args[0], default=str)))
        messages = [call.kwargs for call in send.call_args_list]
        assert len(messages) == 2
        assert messages[0]["activity"]["changes"] == [{"field": "name", "old": "Care plan", "new": "Care"}]
        assert messages[1]["activity"]["changes"] == []
        data = {key: str(value) if value else value for key, value in messages[0]["event_data"].items()}
        assert data == {
            **{"id": changed["id"], "number": changed["number"], "name": "Care", "kind": "retainer"},
            **{"state": "active", "client_id": changed["client_id"], "project_id": str(web.id)},
            **{"starts_on": "2026-06-01", "ends_on": None},
        }
        text = json.dumps(messages, default=str)
        assert not [secret for secret in (*self.SECRETS, "124.00", "52.00") if secret in text]
