# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Adding and changing records with a key: the same checks and history as in the app, and nothing on top."""

from datetime import timedelta

import pytest

from plane.bgtasks.client_portal_task import client_invitation_email
from plane.db.models import (
    Booking,
    ClientCompany,
    ClientContact,
    Deal,
    Expense,
    ProjectMember,
    RecordActivity,
    TimeOff,
)
from plane.tests.contract.app.budget.conftest import Invoices
from plane.utils.budget_periods import today_in
from plane.utils.deals import stages_of

pytestmark = [pytest.mark.contract, pytest.mark.django_db]


@pytest.fixture
def key(ws, key_for, everything):
    return key_for(ws.owner)


@pytest.fixture
def bodies(ws, everything):
    """What makes a new one of each, with ids of a workspace: ``bodies(elsewhere)``."""

    def make(of=everything):
        day = today_in(ws) + timedelta(days=30)
        while day.weekday() > 4:
            day += timedelta(days=1)
        return {
            "contacts": {"name": "Bo Lind", "email": "bo@bakery.test", "company_id": str(of.client.id)},
            "deals": {"name": "New shop", "client_id": str(of.client.id)},
            "expenses": {
                **{"date": "2026-12-12", "text": "Prints", "payer": "us", "amount": "20.00"},
                "budget_id": str(of.budget.id),
            },
            "bookings": {
                **{"project_id": str(of.shop.id), "user_ids": [str(of.person.id)]},
                **{"first_day": str(day), "last_day": str(day)},
            },
            "time-off": {"kind_id": str(of.time_off.kind_id), "first_day": str(day), "last_day": str(day)},
        }

    return make


RECORDS = {
    **{"clients": "client", "contacts": "client_contact", "deals": "deal", "expenses": "expense"},
    **{"bookings": "booking", "time-off": "time_off"},
}


def history(name, record_id):
    rows = RecordActivity.objects.filter(record_type=RECORDS[name], record_id=record_id).order_by("created_at")
    return [(row.verb, row.field, row.source) for row in rows]


def test_adding_and_changing(key, everything, bodies):
    body = bodies()
    lead = key.ok("post", "clients/", {"name": "Lumen"})
    assert (lead["name"], lead["stage"], lead["project_ids"]) == ("Lumen", "lead", [])
    changed = key.ok("patch", f"clients/{lead['id']}/", {"phone": "030 77", "owner_id": str(everything.person.id)})
    assert (changed["phone"], changed["owner_id"]) == ("030 77", str(everything.person.id))
    assert set(history("clients", lead["id"])) == {
        *(("created", "", "api"), ("updated", "owner", "api"), ("updated", "phone", "api"))
    }

    contact = key.ok("post", "contacts/", body["contacts"])
    assert (contact["portal"], contact["company"]["name"]) == ("none", "Bakery")
    assert key.ok("patch", f"contacts/{contact['id']}/", {"job_title": "Baker"})["job_title"] == "Baker"
    key.ok("delete", f"contacts/{contact['id']}/")
    assert history("contacts", contact["id"]) == [
        *(("created", "", "api"), ("updated", "job_title", "api"), ("deleted", "", "api"))
    ]

    deal = key.ok("post", "deals/", body["deals"])
    assert (deal["client"]["name"], deal["state"]) == ("Bakery", "open")
    talking = stages_of(everything.workspace)[1]
    assert key.ok("post", f"deals/{deal['id']}/move/", {"stage_id": str(talking.id)})["stage_id"] == str(talking.id)
    assert key.ok("patch", f"deals/{deal['id']}/", {"rough_value": "1200"})["total"] == "1200.00"
    key.ok("delete", f"deals/{deal['id']}/")
    assert {row[2] for row in history("deals", deal["id"])} == {"api"}
    assert [row[0] for row in history("deals", deal["id"])] == ["created", "updated", "updated", "deleted"]

    expense = key.ok("post", "expenses/", body["expenses"])
    assert (expense["budget"]["name"], expense["amount"]) == ("Bakery care", "20.00")
    assert key.ok("patch", f"expenses/{expense['id']}/", {"amount": "30"})["amount"] == "30.00"
    key.ok("delete", f"expenses/{expense['id']}/")
    assert {row[2] for row in history("expenses", expense["id"])} == {"api"}

    [booking] = key.ok("post", "bookings/", body["bookings"])["results"]
    assert (booking["user_id"], booking["divide"]) == (str(everything.person.id), "full")
    change = {"version": booking["version"], "divide": "per_day", "minutes": 120}
    changed = key.ok("patch", f"bookings/{booking['id']}/", change)
    assert (changed["minutes"], changed["version"] != booking["version"]) == (120, True)
    key.ok("delete", f"bookings/{booking['id']}/?version={changed['version']}")
    assert {row[2] for row in history("bookings", booking["id"])} == {"api"}
    assert not Booking.objects.filter(pk=booking["id"]).exists()


def test_asking_for_time_off_and_taking_it_back(key_for, mia, bodies, everything):
    everything.time_off.kind.__class__.objects.filter(preset="sick").update(needs_approval=True)
    key = key_for(mia)
    asked = key.ok("post", "time-off/", bodies()["time-off"])
    assert (asked["state"], asked["person"]["name"]) == ("waiting", "Mia Diaz")
    assert key.ok("post", f"time-off/{asked['id']}/withdraw/")["state"] == "withdrawn"
    assert {row[2] for row in history("time-off", asked["id"])} == {"api"}
    # Nobody does it for someone else with a key
    refused = key.call("post", "time-off/", {**bodies()["time-off"], "person_id": str(mia.user.id)})
    assert (refused.status_code, refused.data["field"]) == (400, "person_id")


def test_two_bookings_at_once_say_where_they_came_from(key, everything, bodies):
    body = bodies()["bookings"]
    body["user_ids"].append(str(everything.owner.id))
    rows = key.ok("post", "bookings/", body)["results"]
    assert [history("bookings", row["id"])[0][2] for row in rows] == ["api", "api"]


def test_who_cant_in_the_app_cant_with_a_key(ws, admin, person, no_money, key_for, everything, bodies):
    """The same request in the app and with a key, one after the other, for three people without the right."""
    ones = {
        "contacts": everything.contact.id,
        "deals": everything.deal.id,
        "expenses": everything.expense.id,
        "clients": everything.client.id,
    }
    guest = person(role=5, projects=[everything.shop], name="Gus")
    other = person(money="own", projects=[everything.shop], name="Omar")
    booking = f"bookings/{everything.booking.id}/"
    version = {"version": str(everything.booking.stamp)}
    before = [model.objects.count() for model in (ClientContact, Deal, Expense, Booking, ClientCompany)]
    statuses = set()
    for reader in (no_money, other, guest):
        key = key_for(reader)
        for name in ("contacts", "deals", "expenses", "bookings"):
            if reader is other and name in ("contacts", "deals"):
                # They can add these, and so they can with a key
                continue
            body = bodies()[name]
            app, with_key = reader.call("post", f"{name}/", body), key.call("post", f"{name}/", body)
            assert app.status_code == with_key.status_code, (name, app.data, with_key.data)
            statuses.add(app.status_code)
        for name, record_id in ones.items():
            for method, body in (
                ("patch", {"phone": "1"} if name in ("contacts", "clients") else {}),
                ("delete", None),
            ):
                if name == "clients" and method == "delete":
                    continue
                if reader is other and (name, method) == ("contacts", "patch"):
                    continue
                path = f"{name}/{record_id}/"
                app, with_key = reader.call(method, path, body), key.call(method, path, body)
                assert app.status_code == with_key.status_code, (name, method, app.data, with_key.data)
                statuses.add(app.status_code)
        app = reader.call("patch", f"{booking}?first=2026-12-21&days=14", {**version, "is_firm": False})
        with_key = key.call("patch", booking, {**version, "is_firm": False})
        assert app.status_code == with_key.status_code == 403
    assert statuses <= {400, 403, 404}
    assert [model.objects.count() for model in (ClientContact, Deal, Expense, Booking, ClientCompany)] == before


def test_ids_in_the_body_belong_here(key, everything, elsewhere, bodies):
    counts = [model.objects.count() for model in (ClientContact, Deal, Expense, Booking, TimeOff)]
    for name, body in bodies(elsewhere).items():
        response = key.call("post", f"{name}/", body)
        assert response.status_code in (400, 404), (name, response.data)
        assert set(response.data) <= {"error", "field", "code"}
    assert [model.objects.count() for model in (ClientContact, Deal, Expense, Booking, TimeOff)] == counts
    for path, body in (
        (f"contacts/{everything.contact.id}/", {"company_id": str(elsewhere.client.id)}),
        (f"clients/{everything.client.id}/", {"owner_id": str(elsewhere.owner.id)}),
        (f"deals/{everything.deal.id}/", {"client_id": str(elsewhere.client.id)}),
        (f"deals/{everything.deal.id}/", {"owner_id": str(elsewhere.owner.id)}),
        (f"deals/{everything.deal.id}/", {"main_contact_id": str(elsewhere.contact.id)}),
        (f"expenses/{everything.expense.id}/", {"budget_id": str(elsewhere.budget.id)}),
        (f"expenses/{everything.expense.id}/", {"service_id": str(elsewhere.line.id)}),
        (f"expenses/{everything.expense.id}/", {"person_id": str(elsewhere.owner.id)}),
        (
            f"bookings/{everything.booking.id}/",
            {"version": str(everything.booking.stamp), "project_id": str(elsewhere.shop.id)},
        ),
        (
            f"bookings/{everything.booking.id}/",
            {"version": str(everything.booking.stamp), "service_id": str(elsewhere.line.id)},
        ),
    ):
        response = key.call("patch", path, body)
        assert response.status_code in (400, 404), (path, body, response.data)
    moved = key.call("post", f"deals/{everything.deal.id}/move/", {"stage_id": str(elsewhere.deal.stage_id)})
    assert moved.status_code == 400
    for name, record in {
        **{"clients": elsewhere.client, "contacts": elsewhere.contact, "deals": elsewhere.deal},
        "expenses": elsewhere.expense,
    }.items():
        assert key.call("patch", f"{name}/{record.id}/", {}).status_code == 404, name
        if name != "clients":
            assert key.call("delete", f"{name}/{record.id}/").status_code == 404, name


def test_fields_that_a_key_doesnt_set(key, everything, bodies):
    client, contact = f"clients/{everything.client.id}/", f"contacts/{everything.contact.id}/"
    for method, path, name, value in (
        ("patch", client, "hourly_rate", "1"),
        ("patch", client, "name", "Other"),
        ("patch", client, "note", "x"),
        ("patch", client, "project_ids", []),
        ("patch", contact, "can_approve", True),
        ("patch", contact, "handles_invoices", True),
        ("post", "contacts/", "invite", True),
        ("post", "clients/", "email", "a@b.test"),
        ("post", "bookings/", "repeat", {"every": "week", "until": "2027-03-01"}),
        ("patch", f"bookings/{everything.booking.id}/", "scope", "all"),
    ):
        response = key.call(method, path, {name: value})
        assert (response.status_code, response.data.get("field")) == (400, name), (path, name, response.data)
    everything.contact.refresh_from_db()
    assert not everything.contact.handles_invoices


def test_some_records_are_only_read(key, everything):
    for name in ("budgets", "invoices", "proposals"):
        record = getattr(everything, name.removesuffix("s"))
        for method, path in (
            *(("post", f"{name}/"), ("patch", f"{name}/{record.id}/")),
            *(("put", f"{name}/{record.id}/"), ("delete", f"{name}/{record.id}/")),
        ):
            assert key.call(method, path, {}).status_code == 405, (method, path)
    assert key.call("delete", f"clients/{everything.client.id}/").status_code == 405


def test_what_is_agreed_or_invoiced_stays(key, everything):
    won = next(stage for stage in stages_of(everything.workspace) if stage.kind == "won")
    Deal.objects.filter(pk=everything.deal.id).update(stage=won)
    response = key.call("patch", f"deals/{everything.deal.id}/", {"rough_value": "5"})
    assert (response.status_code, response.data["field"]) == (400, "rough_value")
    Invoices().expense(everything.expense.id)
    path = f"expenses/{everything.expense.id}/"
    assert key.call("patch", path, {"amount": "1"}).status_code == 400
    assert key.call("delete", path).status_code == 400
    everything.expense.refresh_from_db()
    assert (everything.expense.amount, everything.expense.deleted_at) == (250, None)


def test_an_old_version_of_a_booking(key, everything):
    path, first = f"bookings/{everything.booking.id}/", str(everything.booking.stamp)
    key.ok("patch", path, {"version": first, "is_firm": False})
    for response in (
        key.call("patch", path, {"version": first, "is_firm": True}),
        key.call("delete", f"{path}?version={first}"),
    ):
        assert response.status_code == 409
        assert set(response.data) == {"error", "code"}
    assert key.call("patch", path, {"is_firm": True}).status_code == 400


def test_a_conflict_holds_no_record(key, everything):
    won = next(stage for stage in stages_of(everything.workspace) if stage.kind == "won")
    Deal.objects.filter(pk=everything.deal.id).update(stage=won)
    response = key.call("post", f"deals/{everything.deal.id}/move/", {"stage_id": str(everything.deal.stage_id)})
    assert response.status_code in (400, 409)
    assert set(response.data) <= {"error", "field", "code"}


def test_nobody_is_mailed_or_let_in(monkeypatch, key, everything, bodies):
    mails = []
    monkeypatch.setattr(client_invitation_email, "delay", lambda *args: mails.append(args))
    contact = key.ok("post", "contacts/", bodies()["contacts"])
    assert mails == []
    assert ClientContact.objects.get(pk=contact["id"]).invited_at is None


def test_a_booking_doesnt_add_someone_to_a_project_unasked(key, everything, bodies, person):
    outsider = person(name="Lea")
    body = {**bodies()["bookings"], "user_ids": [str(outsider.user.id)]}
    response = key.call("post", "bookings/", body)
    assert (response.status_code, response.data["code"]) == (409, "adds_people")
    assert "Shop" not in response.data["error"]
    assert not ProjectMember.objects.filter(member=outsider.user).exists()


def test_a_list_or_a_word_as_body(key):
    for name in ("clients", "contacts", "deals", "expenses", "bookings", "time-off"):
        for body in ([{"name": "x"}], "x"):
            response = key.call("post", f"{name}/", body)
            assert (response.status_code, set(response.data)) == (400, {"error"}), (name, response.data)


def test_a_contact_without_a_client_stays_with_who_added_them(key_for, mia, person, everything):
    contact = key_for(mia).ok("post", "contacts/", {"name": "Eve", "email": "eve@free.test"})
    other = key_for(person(money="own", name="Omar"))
    assert key_for(mia).ok("get", f"contacts/{contact['id']}/")["company"] is None
    assert other.call("get", f"contacts/{contact['id']}/").status_code == 404
