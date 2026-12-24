# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""What a webhook hears about clients and their people, and the names that never leave."""

import json

import pytest
from django.http import HttpResponse
from django.test import RequestFactory

from plane.bgtasks.logger_task import process_logs
from plane.db.models import ClientContact, RecordActivity
from plane.middleware.logger import APITokenLogMiddleware
from plane.utils.origin import acting_through, current_source

pytestmark = [pytest.mark.contract, pytest.mark.django_db]


def history(record_type, record):
    return RecordActivity.objects.filter(record_type=record_type, record_id=record.id).order_by("created_at")


def test_project_name_never_leaves_with_a_budget(admin, make_project, make_client, told):
    secret = make_project("MRG")
    client = make_client("Riverside", secret)
    budget = admin.make_budget(client_id=str(client.id))
    [message] = told(lambda: admin.ok("patch", f"budgets/{budget['id']}/", {"project_id": str(secret.id)}))
    assert message["activity"]["changes"] == [{"field": "project", "old": None, "new": {"id": str(secret.id)}}]
    assert secret.name not in json.dumps(message)


def test_time_sends_ids_of_project_and_work_item(admin, item, told):
    entry = admin.logged(item)
    path = f"projects/{item.project_id}/issues/{item.id}/time/{entry['id']}/"
    messages = told(lambda: admin.ok("patch", path, {"minutes": 90, "date": "2026-12-10"}))
    messages += told(lambda: admin.logged(item))
    fields = {change["field"]: change["new"] for message in messages for change in message["activity"]["changes"]}
    assert fields["minutes"] == 90
    for name in (item.name, item.project.name):
        assert name not in json.dumps(messages)


def test_a_new_name_is_an_event(admin, bakery, told):
    [message] = told(lambda: admin.ok("patch", f"clients/{bakery.id}/", {"name": "Bakery & Co"}))
    assert (message["event"], message["action"]) == ("client", "updated")
    assert message["activity"]["changes"] == [{"field": "name", "old": "Bakery", "new": "Bakery & Co"}]


def test_saving_the_same_again_is_no_event(admin, bakery, told):
    assert told(lambda: admin.ok("patch", f"clients/{bakery.id}/", {"name": "Bakery"})) == []


def test_projects_of_a_client_change_without_their_names(admin, web, bakery, make_project, told):
    secret = make_project("MRG")
    data = {"project_ids": [str(web.id), str(secret.id)], "shares_new_work": True, "monthly_hours": 20}
    [message] = told(lambda: admin.ok("patch", f"clients/{bakery.id}/", data))
    assert message["activity"]["changes"] == []
    rows = {row.field: (row.old_value, row.new_value) for row in history("client", bakery)}
    assert rows == {"projects": (None, None), "shares_new_work": (False, True), "monthly_hours": (None, 20)}


def test_contacts_from_the_client_page_are_events(admin, bakery, told):
    contacts = f"clients/{bakery.id}/contacts/"
    [added] = told(lambda: admin.ok("post", contacts, {"email": "ann@bakery.test", "name": "Ann", "invite": False}))
    ann = ClientContact.objects.get()
    [changed] = told(lambda: admin.ok("patch", f"{contacts}{ann.id}/", {"handles_invoices": True}))
    nothing = told(lambda: admin.ok("patch", f"{contacts}{ann.id}/", {"handles_invoices": True}))
    [deleted] = told(lambda: admin.ok("delete", f"{contacts}{ann.id}/"))
    assert [row["action"] for row in (added, changed, deleted)] == ["created", "updated", "deleted"]
    assert {row["event"] for row in (added, changed, deleted)} == {"client_contact"}
    assert (nothing, deleted["event_data"]) == ([], {"id": str(ann.id)})
    assert [row.field for row in history("client_contact", ann)] == ["", "handles_invoices", ""]


def test_the_first_contact_of_a_new_client_is_an_event(admin, told, ws, eager):
    messages = told(lambda: admin.ok("post", "clients/", {"name": "Lumen", "email": "dana@lumen.test"}))
    assert [(row["event"], row["action"]) for row in messages if row["event"].startswith("client")] == [
        ("client", "created"),
        ("client_contact", "created"),
    ]


def test_deleting_on_the_client_page_leaves_the_deals(admin, riverside, deal, cleo):
    deal.main_contact = cleo
    deal.save()
    admin.ok("delete", f"clients/{riverside.id}/contacts/{cleo.id}/")
    deal.refresh_from_db()
    assert deal.main_contact_id is None


def test_a_change_with_a_key_says_so(admin, bakery):
    with acting_through("api"):
        admin.ok("patch", f"clients/{bakery.id}/", {"phone": "030 1234"})
    admin.ok("patch", f"clients/{bakery.id}/", {"phone": "030 5678"})
    assert [row.source for row in history("client", bakery)] == ["api", "app"]


def test_origin_is_the_app_again_after_an_error():
    with pytest.raises(ValueError), acting_through("api"):
        assert current_source() == "api"
        raise ValueError
    assert current_source() == "app"


@pytest.mark.parametrize("keeps_none", [True, False])
def test_the_log_keeps_no_bodies_when_asked(monkeypatch, keeps_none):
    logs = []
    monkeypatch.setattr(process_logs, "delay", lambda log_data: logs.append(log_data))

    def view(request):
        request.api_key_authenticated = True
        if keeps_none:
            request.keeps_no_bodies = True
        return HttpResponse('{"total": "4000.00"}')

    request = RequestFactory().post(
        "/api/v1/workspaces/northside/contacts/?search=ann",
        '{"note": "Pays late"}',
        content_type="application/json",
        headers={"X-Api-Key": "key"},
    )
    APITokenLogMiddleware(view)(request)
    [log] = logs
    kept = (log["query_params"], log["body"], log["response_body"])
    assert kept == (("", None, None) if keeps_none else ("search=ann", '{"note": "Pays late"}', '{"total": "4000.00"}'))
    assert (log["path"], log["response_code"]) == ("/api/v1/workspaces/northside/contacts/", 200)
