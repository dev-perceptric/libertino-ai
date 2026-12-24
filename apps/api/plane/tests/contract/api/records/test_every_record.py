# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Every address of the new records at once: what never leaves, and who gets nothing.

A new address that isn't in these lists fails a test.
"""

import json

import pytest
from rest_framework.test import APIClient

from plane.api.urls import record
from plane.api.views.records.base import KeyView, Shape
from plane.app.views.deal.deal import DealsEndpoint
from plane.db.models import ClientContact
from plane.tests.contract.app.reach.records import SECRETS
from plane.tests.factories import UserFactory
from plane.utils.modules import turn_off

pytestmark = [pytest.mark.contract, pytest.mark.django_db]

# The list, what one of them is called in ``one_of_each``, its module, and the same list in the app
LISTS = {
    "clients": ("client", "clients", "clients/"),
    "contacts": ("contact", "clients", "contacts/"),
    "deals": ("deal", "sales", "deals/"),
    "proposals": ("proposal", "sales", None),
    "budgets": ("budget", "budgets", "budgets/"),
    "expenses": ("expense", "budgets", "expenses/"),
    "invoices": ("invoice", "billing", "invoices/"),
    "bookings": ("booking", "planning", None),
    "time-off": ("time_off", "time_off", "time-off/requests/"),
}
MORE = {"deals/<uuid:deal_id>/move/", "time-off/<uuid:pk>/withdraw/"}
# "Nobody sees what people cost." The rest of the names are on the pages of the app, and stay there
NAMES = {
    *("link", "content", "style", "emails", "recipients", "client_credit", "hourly_rate", "token", "note"),
    *("answer", "file", "project_name", "cost", "profit", "margin", "lost_note", "main_contact", "steps", "can_edit"),
    *("contacts", "handles_invoices", "can_approve", "questions", "link_token", "send_plan", "avatar_url"),
}


def names_in(data):
    if isinstance(data, list):
        return set().union(*(names_in(row) for row in data)) if data else set()
    if isinstance(data, dict):
        return set(data) | names_in(list(data.values()))
    return set()


def addresses(everything):
    return [
        path
        for name, (record_name, *_) in LISTS.items()
        for path in (f"{name}/", f"{name}/{getattr(everything, record_name).id}/")
    ]


def test_every_address_is_in_these_lists():
    known = {f"{name}/" for name in LISTS}
    found = {str(row.pattern).removeprefix("workspaces/<str:slug>/") for row in record.urlpatterns}
    ones = {address for address in found if address.count("/") == 2 and address.partition("/")[0] in LISTS}
    assert {address.partition("/")[0] for address in ones} == set(LISTS)
    assert found == known | ones | MORE


@pytest.mark.parametrize("name", LISTS)
def test_nothing_secret_leaves(ws, key_for, everything, name):
    key, row = key_for(ws.owner), getattr(everything, LISTS[name][0])
    everything.time_off.person = ws.owner
    everything.time_off.save()
    answers = [key.ok("get", f"{name}/?scope=mine&with_profit=true"), key.ok("get", f"{name}/{row.id}/")]
    assert str(row.id) in {found["id"] for found in answers[0]["results"]}
    text = json.dumps(answers, default=str)
    assert [secret for secret in SECRETS if secret in text] == []
    assert names_in(answers) & NAMES == set()
    # Someone who looks at the shape of an answer can use both the same way
    assert set(answers[0]["results"][0]) <= set(answers[1])


@pytest.mark.parametrize("name", [name for name in LISTS if LISTS[name][2]])
def test_a_key_sees_what_its_person_sees(admin, mia, no_money, person, key_for, everything, name):
    onlooker = person(projects=[everything.shop], name="Pia")
    for reader in (admin, mia, no_money, onlooker):
        response, key = reader.call("get", LISTS[name][2]), key_for(reader)
        with_key = key.call("get", f"{name}/")
        assert with_key.status_code == response.status_code
        if response.status_code == 200:
            data = response.data
            rows = data if isinstance(data, list) else data.get("budgets", data.get("results"))
            assert {row["id"] for row in with_key.data["results"]} == {row["id"] for row in rows}
            assert with_key.data["total"] == len(rows)


def test_guests_strangers_and_clients_get_nothing(person, key_for, everything, elsewhere):
    portal = UserFactory()
    ClientContact.objects.filter(pk=everything.contact.id).update(user=portal)
    outsiders = [person(role=5, projects=[everything.shop]), elsewhere.owner, portal]
    for path in addresses(everything):
        for outsider in outsiders:
            response = key_for(outsider).call("get", path)
            assert response.status_code == 403, (path, response.data)
            assert set(response.data) == {"error"}


def test_what_is_elsewhere_is_not_there(ws, key_for, everything, elsewhere):
    key = key_for(ws.owner)
    for name, (record_name, *_) in LISTS.items():
        response = key.call("get", f"{name}/{getattr(elsewhere, record_name).id}/")
        assert (response.status_code, set(response.data)) == (404, {"error"}), name
        assert str(getattr(elsewhere, record_name).id) not in json.dumps(key.ok("get", f"{name}/"), default=str)


@pytest.mark.parametrize("module", sorted({module for _, module, _ in LISTS.values()}))
def test_a_module_that_is_off_is_not_there(ws, key_for, everything, module):
    turn_off(ws, module)
    key = key_for(ws.owner)
    for name, (record_name, own_module, _) in LISTS.items():
        if own_module == module:
            for path in (f"{name}/", f"{name}/{getattr(everything, record_name).id}/"):
                assert key.call("get", path).status_code == 404, path


def test_no_key_and_a_session_open_nothing(ws, admin, key_for, everything):
    signed_in = APIClient()
    signed_in.force_login(ws.owner)
    wrong = APIClient(HTTP_X_API_KEY="plane_api_nothing")
    for client in (APIClient(), signed_in, wrong):
        # What the rest of the API answers
        refused = client.get("/api/v1/users/me/").status_code
        assert refused in (401, 403)
        for path in addresses(everything):
            assert client.get(f"/api/v1/workspaces/northside/{path}").status_code == refused, path


def test_a_view_without_a_shape_cant_exist():
    with pytest.raises(TypeError):
        type("NoShape", (KeyView, DealsEndpoint), {"http_method_names": ["get"]})
    with pytest.raises(TypeError):
        type("NoMethods", (KeyView, DealsEndpoint), {"shape": Shape("id")})
    with pytest.raises(TypeError):
        # It takes anything the app takes, so it has to say what
        type("NoFields", (KeyView, DealsEndpoint), {"shape": Shape("id"), "http_method_names": ["get", "post"]})


def test_a_shape_only_lets_known_names_through():
    shape = Shape("id", "total", client=Shape("id"), lines=[Shape("text")])
    data = {"id": 1, "link": "/i/x", "client": {"id": 2, "note": "x"}, "lines": [{"text": "a", "cost": 3}]}
    assert shape.cut(data) == {"id": 1, "client": {"id": 2}, "lines": [{"text": "a"}]}
    assert shape.cut({"client": None, "lines": []}) == {"client": None, "lines": []}
    # Something that was a value before holds more now, so nothing of it leaves
    assert shape.cut({"id": {"secret": 1}, "total": ["x"]}) == {}
