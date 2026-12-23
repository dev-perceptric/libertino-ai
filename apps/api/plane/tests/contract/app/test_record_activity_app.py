# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""The history of a record: what is written, what is published, and who may read it."""

from datetime import date
from decimal import Decimal
from uuid import uuid4

import pytest
from django.db import transaction

from plane.bgtasks import event_task
from plane.bgtasks.event_task import publish_event
from plane.db.models import ClientCompany, ProjectUpdate, RecordActivity
from plane.tests.factories import ProjectFactory
from plane.tests.team import BASE, OTHER, client_for
from plane.utils import registry
from plane.utils.activity import Change, changes_between, event_record_types, record_activity, record_model
from plane.utils.modules import turn_off

pytestmark = [pytest.mark.contract, pytest.mark.django_db]

EVENT_KEYS = {
    "id",
    "workspace_id",
    "slug",
    "project_id",
    "record_type",
    "record_id",
    "verb",
    "changes",
    "actor_id",
    "at",
    "source",
    "depth",
}
heard = []


@pytest.fixture
def update(ws, project):
    return ProjectUpdate.objects.create(project=project, author=ws.owner, health="on_track", text="Going well")


def _history(client, record, query="", base=BASE):
    return client.get(f"{base}/activity/{record.RECORD_TYPE}/{record.pk}/{query}")


def test_changes_between_lists_only_what_differs():
    before, after = {"name": "a", "price": 1, "note": "x"}, {"price": 1, "name": "b"}
    assert changes_between(before, after) == [Change("name", "a", "b")]
    assert changes_between({"price": 1}, {"price": 2}, money={"price"}) == [Change("price", 1, 2, is_money=True)]
    assert changes_between({}, {"name": "b"}) == [Change("name", None, "b")]


def test_one_change_is_one_event_with_all_fields(ws, project, update, events):
    changes = [Change("health", "on_track", "at_risk"), Change("text", "a", "b")]
    [event] = events(lambda: record_activity(update, "updated", actor=ws.owner, changes=changes, source="api", depth=2))
    assert set(event) == EVENT_KEYS
    assert event["workspace_id"] == str(ws.id) and event["slug"] == "northside"
    assert (event["record_type"], event["record_id"]) == ("project_update", str(update.id))
    assert (event["project_id"], event["actor_id"]) == (str(project.id), str(ws.owner_id))
    assert (event["verb"], event["source"], event["depth"]) == ("updated", "api", 2)
    assert event["changes"][0] == {"field": "health", "old": "on_track", "new": "at_risk", "is_money": False}
    rows = RecordActivity.objects.all()
    assert {str(row.event_id) for row in rows} == {event["id"]}
    assert [row.field for row in rows] == ["health", "text"]


def test_a_change_without_fields_is_one_row(ws, update, events):
    [event] = events(lambda: record_activity(update, "deleted", actor=None))
    assert (event["changes"], event["actor_id"]) == ([], None)
    row = RecordActivity.objects.get()
    assert (row.verb, row.field, row.actor) == ("deleted", "", None)


def test_nothing_is_published_when_the_transaction_rolls_back(ws, update, events):
    def change():
        with pytest.raises(ValueError), transaction.atomic():
            record_activity(update, "deleted", actor=ws.owner)
            raise ValueError

    assert events(change) == []
    assert not RecordActivity.objects.exists()


def test_update_without_changes_is_ignored(ws, update, events):
    assert events(lambda: record_activity(update, "updated", actor=ws.owner)) == []
    assert not RecordActivity.objects.exists()


def test_dates_decimals_and_ids_are_stored_as_json(ws, update, events):
    key = uuid4()
    changes = [
        Change("due", None, date(2026, 12, 22)),
        Change("price", Decimal("12.50"), Decimal("13.00")),
        Change("person", None, {"id": key, "name": "Mia"}),
    ]
    [event] = events(lambda: record_activity(update, "updated", actor=ws.owner, changes=changes))
    assert [(row["old"], row["new"]) for row in event["changes"]] == [
        (None, "2026-12-22"),
        ("12.50", "13.00"),
        (None, {"id": str(key), "name": "Mia"}),
    ]
    assert [row.new_value for row in RecordActivity.objects.all()] == [row["new"] for row in event["changes"]]


def test_record_types():
    assert record_model("project_update") is ProjectUpdate
    assert record_model("client") is ClientCompany
    assert record_model("x") is None
    known = {"project", "project_update", "client", "client_contact", "request", "review"}
    assert known <= event_record_types()


class TestReading:
    def test_history_is_newest_first_and_paged(self, admin, ws, update):
        record_activity(update, "created", actor=ws.owner)
        record_activity(update, "updated", actor=ws.owner, changes=[Change("text", "a", "b"), Change("health", 1, 2)])
        data = _history(admin, update).data
        assert data["total"] == 3
        assert [(row["verb"], row["field"]) for row in data["results"]] == [
            ("updated", "text"),
            ("updated", "health"),
            ("created", ""),
        ]
        first = data["results"][0]
        assert (first["old"], first["new"], first["source"]) == ("a", "b", "app")
        assert first["actor"] == {"id": str(ws.owner_id), "name": "Tess Hill", "avatar_url": None}
        assert set(first) == {"id", "event_id", "verb", "field", "old", "new", "actor", "at", "source"}
        assert first["event_id"] == data["results"][1]["event_id"]

        page = _history(admin, update, "?limit=1&offset=2").data
        assert (page["total"], [row["verb"] for row in page["results"]]) == (3, ["created"])
        assert _history(admin, update, "?limit=500").status_code == 200
        assert _history(admin, update, "?limit=x").status_code == 400

    def test_a_long_history_comes_in_pages_of_at_most_200(self, admin, ws, update):
        record_activity(update, "updated", actor=ws.owner, changes=[Change(f"f{n}", 0, n) for n in range(1, 206)])
        assert len(_history(admin, update, "?limit=500").data["results"]) == 200
        assert len(_history(admin, update).data["results"]) == 50

    def test_money_is_for_people_who_may_see_it(self, admin, ws, person, project, update, monkeypatch):
        member = client_for(person(projects=[project]))
        changes = [Change("text", "a", "b"), Change("price", 1, 2, is_money=True)]
        record_activity(update, "updated", actor=ws.owner, changes=changes)
        seen = _history(member, update).data
        assert (seen["total"], [row["field"] for row in seen["results"]]) == (1, ["text"])
        assert _history(admin, update).data["total"] == 2
        monkeypatch.setattr(ProjectUpdate, "shows_money_to", lambda self, user: user != ws.owner, raising=False)
        assert _history(member, update).data["total"] == 2
        assert _history(admin, update).data["total"] == 1

    def test_only_records_you_can_open(self, admin, ws, person, project, update, other_ws):
        record_activity(update, "created", actor=ws.owner)
        assert _history(client_for(person(projects=[project])), update).status_code == 200
        # Not in the project
        assert _history(client_for(person()), update).status_code == 404
        # The other workspace, from both sides
        olga = client_for(other_ws.owner)
        assert _history(olga, update).status_code == 403
        assert _history(olga, update, base=OTHER).status_code == 404
        assert admin.get(f"{BASE}/activity/milestoness/{update.pk}/").status_code == 404
        assert admin.get(f"{BASE}/activity/project_update/{uuid4()}/").status_code == 404

    def test_project_guests_do_not_read_updates(self, ws, person, project, update):
        """They can't open the overview either, where the updates are."""
        reader = person()
        project.project_projectmember.create(member=reader, project=project, role=5)
        assert _history(client_for(reader), update).status_code == 404

    def test_a_deleted_record_has_no_history_page(self, admin, ws, update):
        record_activity(update, "created", actor=ws.owner)
        update.delete()
        assert _history(admin, update).status_code == 404

    def test_guest_is_refused(self, person, project, update):
        assert _history(client_for(person(role=5, projects=[project])), update).status_code == 403

    def test_history_has_no_way_to_change_it(self, admin, update):
        for method in ("post", "patch", "put", "delete"):
            url = f"{BASE}/activity/project_update/{update.pk}/"
            assert getattr(admin, method)(url, {}, format="json").status_code == 405

    def test_every_type_that_exists_can_be_opened(self, admin, ws, project):
        client = ClientCompany.objects.create(workspace=ws, name="Bakery")
        contact = client.contacts.create(email="cleo@bakery.test")
        for record in (project, client, contact):
            record_activity(record, "created", actor=ws.owner)
            assert _history(admin, record).data["total"] == 1, record.RECORD_TYPE

    def test_client_history_is_gone_with_clients_off(self, admin, ws):
        client = ClientCompany.objects.create(workspace=ws, name="Bakery")
        turn_off(ws, "clients")
        assert _history(admin, client).status_code == 404

    def test_pages_cost_the_same_number_of_queries(self, admin, ws, person, update, django_assert_max_num_queries):
        for number in range(30):
            record_activity(
                update, "updated", actor=person(f"Person {number}"), changes=[Change("text", number, number + 1)]
            )
        with django_assert_max_num_queries(8):
            assert _history(admin, update).data["total"] == 30


def listener_that_fails(event):
    raise ValueError("Broken")


def listener(event):
    heard.append(event["id"])


def test_a_failing_listener_does_not_stop_the_next(ws, monkeypatch):
    here = "plane.tests.contract.app.test_record_activity_app"
    monkeypatch.setattr(registry, "EVENT_LISTENERS", [f"{here}.listener_that_fails", f"{here}.listener"])
    logged = []
    monkeypatch.setattr(event_task, "log_exception", logged.append)
    heard.clear()
    publish_event(
        {
            "id": "1",
            "workspace_id": str(ws.id),
            "slug": ws.slug,
            "record_type": "report",
            "record_id": str(uuid4()),
            "verb": "created",
            "changes": [],
        }
    )
    assert heard == ["1"]
    assert [str(error) for error in logged] == ["Broken"]
