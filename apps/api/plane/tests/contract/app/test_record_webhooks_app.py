# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Webhooks for new kinds of records: who gets them, what's in them, and what never leaves."""

import json

import pytest

from plane.bgtasks.event_task import publish_event, send_to_webhooks, without_names
from plane.bgtasks.webhook_task import webhook_activity, webhook_send_task
from plane.db.models import ClientCompany, ProjectUpdate, Webhook
from plane.tests.team import BASE
from plane.utils.activity import Change, record_activity

pytestmark = [pytest.mark.contract, pytest.mark.django_db]


@pytest.fixture
def sent(monkeypatch):
    """What goes out, in place of real requests."""
    calls = []
    monkeypatch.setattr(webhook_send_task, "delay", lambda **kwargs: calls.append(kwargs))
    return calls


@pytest.fixture
def hook(ws):
    def add(workspace=ws, **fields):
        number = Webhook.objects.count()
        return Webhook.objects.create(workspace=workspace, url=f"https://hooks.example/{number}", **fields)

    return add


@pytest.fixture
def update(ws, project):
    return ProjectUpdate.objects.create(project=project, author=ws.owner, health="at_risk", text="Behind")


@pytest.fixture
def tell(events):
    """Record a change and let the webhooks hear about it."""

    def run(record, verb, **fields):
        for event in events(lambda: record_activity(record, verb, **fields)):
            publish_event(event)
            return event

    return run


def test_ticked_record_reaches_the_webhook(ws, project, update, hook, sent, tell, settings):
    settings.WEB_URL = "https://app.example"
    wanted = hook(records=["project_update"])
    hook(records=["review"])
    hook(records=[], project=True, issue=True)
    hook(records=["project_update"], is_active=False)
    event = tell(update, "updated", actor=ws.owner, changes=[Change("health", "on_track", "at_risk")])
    assert sent == [
        {
            "webhook_id": str(wanted.id),
            "slug": "northside",
            "event": "project_update",
            "event_data": {"id": str(update.id), "project_id": str(project.id), "health": "at_risk"},
            "action": "updated",
            "current_site": "https://app.example",
            "activity": {
                "changes": [{"field": "health", "old": "on_track", "new": "at_risk"}],
                "actor": {"id": str(ws.owner_id), "display_name": ws.owner.display_name},
                "at": event["at"],
                "source": "app",
            },
        }
    ]
    json.dumps(sent)


def test_star_gets_every_record(ws, update, hook, sent, tell):
    star = hook(records=["*"])
    tell(update, "created", actor=ws.owner)
    tell(ClientCompany.objects.create(workspace=ws, name="Bakery"), "created", actor=None)
    assert [(row["webhook_id"], row["event"]) for row in sent] == [
        (str(star.id), "project_update"),
        (str(star.id), "client"),
    ]
    assert sent[1]["activity"]["actor"] is None


def test_money_never_leaves(ws, update, hook, sent, tell):
    hook(records=["*"])
    price = Change("price", "10.00", "12.00", is_money=True)
    tell(update, "updated", actor=ws.owner, changes=[price])
    assert sent == []
    tell(update, "updated", actor=ws.owner, changes=[price, Change("health", "on_track", "at_risk")])
    assert [row["field"] for row in sent[0]["activity"]["changes"]] == ["health"]
    assert "12.00" not in json.dumps(sent)


def test_the_text_of_an_update_never_leaves(admin, ws, project, update, hook, sent, events):
    """Without a client it's only for the team, and an edit has both wordings."""
    hook(records=["*"])
    url = f"{BASE}/projects/{project.id}/updates/{update.id}/"
    for data in ({"text": "Still behind"}, {"text": "Behind on paying", "health": "off_track"}):
        for event in events(lambda: admin.patch(url, data, format="json")):
            assert event["changes"][-1]["field"] == "text"
            publish_event(event)
    assert [row["activity"]["changes"] for row in sent] == [
        [],
        [{"field": "health", "old": "at_risk", "new": "off_track"}],
    ]
    assert "ehind" not in json.dumps(sent)


def test_a_field_leaves_only_when_the_model_names_it(ws, update, hook, sent, tell):
    hook(records=["*"])
    company = ClientCompany.objects.create(workspace=ws, name="Bakery")
    tell(company, "updated", actor=ws.owner, changes=[Change("notes", "Pays late", None)])
    [message] = sent
    assert (message["action"], message["activity"]["changes"]) == ("updated", [])


def test_a_deleted_record_sends_its_id_only(ws, update, hook, sent, tell):
    hook(records=["*"])
    tell(update, "deleted", actor=ws.owner)
    assert (sent[0]["action"], sent[0]["event_data"]) == ("deleted", {"id": str(update.id)})
    # Deleted before its earlier event was handled
    update.delete()
    tell(update, "updated", actor=ws.owner, changes=[Change("health", "on_track", "at_risk")])
    assert sent[1]["event_data"] == {"id": str(update.id)}


def test_projects_and_work_items_are_not_sent_twice(ws, project, hook, sent, tell):
    """Creating, changing and deleting them already has its own webhook."""
    hook(records=["*"])
    with_projects = hook(project=True, issue=True)
    for verb in ("created", "updated", "deleted"):
        tell(project, verb, actor=ws.owner, changes=[Change("name", "a", "b")])
    send_to_webhooks({"record_type": "work_item", "workspace_id": str(ws.id), "verb": "updated", "changes": []})
    assert sent == []
    tell(project, "closed", actor=ws.owner)
    assert [(row["webhook_id"], row["action"]) for row in sent] == [(str(with_projects.id), "closed")]


def test_webhook_of_another_workspace_gets_nothing(ws, other_ws, update, hook, sent, tell):
    hook(workspace=other_ws, records=["*"], project=True)
    tell(update, "created", actor=ws.owner)
    assert sent == []


def _older(ws, event):
    webhook_activity(
        event=event,
        verb="deleted",
        field=None,
        old_value=None,
        new_value=None,
        actor_id=str(ws.owner_id),
        slug=ws.slug,
        current_site="https://app.example",
        event_id=str(ws.id),
        old_identifier=None,
        new_identifier=None,
    )


def test_unknown_event_name_reaches_nobody(ws, hook, sent):
    hook(project=True, issue=True, module=True, cycle=True, issue_comment=True, records=["*"])
    _older(ws, "milestone")
    assert sent == []


@pytest.mark.parametrize(
    "event, switch",
    [
        ("project", "project"),
        ("issue", "issue"),
        ("intake_issue", "issue"),
        ("module", "module"),
        ("module_issue", "module"),
        ("cycle", "cycle"),
        ("cycle_issue", "cycle"),
        ("issue_comment", "issue_comment"),
    ],
)
def test_older_events_go_to_their_own_switch(ws, hook, sent, event, switch):
    switches = {"project", "issue", "module", "cycle", "issue_comment"}
    wanted = hook(**{switch: True})
    hook(**{name: True for name in switches - {switch}})
    _older(ws, event)
    assert [row["webhook_id"] for row in sent] == [wanted.id]


class TestForm:
    URL = f"{BASE}/webhooks/"

    @pytest.fixture(autouse=True)
    def known_address(self, monkeypatch):
        """The form looks the address up, which tests can't."""
        monkeypatch.setattr("plane.app.serializers.webhook.validate_url", lambda *args, **kwargs: None)

    def test_records_are_saved_and_returned(self, admin):
        data = {"url": "https://hooks.example/a", "records": ["request", "review", "request"]}
        made = admin.post(self.URL, data, format="json")
        assert (made.status_code, made.data["records"]) == (201, ["request", "review"])
        assert admin.get(self.URL).data[0]["records"] == ["request", "review"]
        url = f"{self.URL}{made.data['id']}/"
        assert admin.get(url).data["records"] == ["request", "review"]
        changed = admin.patch(url, {"records": ["*"]}, format="json")
        assert (changed.status_code, changed.data["records"]) == (200, ["*"])
        assert Webhook.objects.get().records == ["*"]

    @pytest.mark.parametrize("records", [["project"], ["work_item"], ["x"], "request", {"request": True}, [1], [["*"]]])
    def test_other_names_are_refused(self, admin, records):
        response = admin.post(self.URL, {"url": "https://hooks.example/a", "records": records}, format="json")
        assert (response.status_code, response.data) == (400, {"records": ["Pick records from the list."]})
        assert not Webhook.objects.exists()

    def test_without_records_nothing_is_ticked(self, admin):
        made = admin.post(self.URL, {"url": "https://hooks.example/a", "issue": True}, format="json")
        assert (made.status_code, made.data["records"]) == (201, [])


@pytest.mark.parametrize(
    "old, new, sent_old, sent_new",
    [
        (None, {"id": "7", "name": "Merger"}, None, {"id": "7"}),
        ({"id": "7", "name": "Merger", "color": "red"}, None, {"id": "7"}, None),
        ("MRG-1 Buy them", "MRG-2 Sell them", None, None),
        ({"name": "Merger"}, ["Merger"], None, None),
    ],
)
@pytest.mark.parametrize("field", ["project", "work_item"])
def test_projects_and_work_items_only_have_an_id(field, old, new, sent_old, sent_new):
    change = {"field": field, "old": old, "new": new}
    assert without_names(change) == {"field": field, "old": sent_old, "new": sent_new}
    assert change["new"] == new


def test_other_fields_keep_their_values():
    change = {"field": "client", "old": None, "new": {"id": "7", "name": "Bakery"}}
    assert without_names(change) == change
