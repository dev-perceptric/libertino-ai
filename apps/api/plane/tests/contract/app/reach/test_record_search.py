# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""What the search of the workspace finds of clients, deals, invoices and the other records, and for whom."""

import json
from datetime import timedelta

import pytest
from django.db import connection
from django.test.utils import CaptureQueriesContext

from plane.db.models import Booking, InvoiceLine, PlanSettings, Placeholder, TimeOff
from plane.tests.contract.app.budget.conftest import Person
from plane.tests.contract.app.reach.records import SECRETS
from plane.tests.factories import UserFactory, WorkspaceMemberFactory
from plane.utils.budget_periods import today_in
from plane.utils.modules import turn_off

pytestmark = [pytest.mark.contract, pytest.mark.django_db]

RECORDS = {"client", "contact", "deal", "proposal", "budget", "expense", "invoice", "booking", "time_off"}
# What finds each of them, next to the name of the client
WORDS = {
    **{"client": ["bakery.test"], "contact": ["ann bak", "ann@bakery"], "deal": ["bakery web"]},
    **{"proposal": ["bakery prop", "PRO-0001", "bakery web"], "budget": ["bakery care", "BUD-0900"]},
    **{"expense": ["photos of", "bakery photos", "EXP-0900"], "invoice": ["INV-0001", "bakery winter"]},
    **{"booking": ["mia di"], "time_off": ["mia di"]},
}


def search(person, text, **params):
    query = "&".join(f"{key}={value}" for key, value in {"workspace_search": "true", **params}.items())
    results = person.ok("get", f"search/?search={text}&{query}")["results"]
    return {key: rows for key, rows in results.items() if key in RECORDS}


def ids(rows):
    return [row["id"] for row in rows]


@pytest.mark.parametrize("record", sorted(RECORDS))
def test_who_finds_what(admin, mia, no_money, everything, elsewhere, record):
    row = getattr(everything, record)
    for text in WORDS[record]:
        for reader in (admin, mia):
            assert str(row.id) in ids(search(reader, text)[record]), text
        # Nina is on another project, and sees no money
        found = str(row.id) in ids(search(no_money, text)[record])
        assert found is (record == "booking"), text


def test_someone_on_the_project_finds_the_client_and_its_people(person, everything):
    reader = person(projects=[everything.shop])
    found = search(reader, "bakery")
    assert (ids(found["client"]), ids(found["contact"])) == ([str(everything.client.id)], [str(everything.contact.id)])
    assert all(found[key] == [] for key in ("deal", "proposal", "expense", "invoice", "budget"))


def test_a_row_has_what_its_link_needs(admin, everything):
    found, person, booking = search(admin, "bakery"), search(admin, "mia di"), everything.booking
    assert found["client"] == [
        {"id": str(everything.client.id), "name": "Bakery", "detail": "", "workspace__slug": "northside"}
    ]
    assert (found["contact"][0]["name"], found["contact"][0]["detail"]) == ("Ann Bakery", "Bakery")
    assert (found["deal"][0]["name"], found["deal"][0]["detail"]) == ("Bakery website", "Bakery")
    assert (found["proposal"][0]["name"], found["proposal"][0]["detail"]) == ("Bakery proposal", "PRO-0001")
    assert found["proposal"][0]["deal_id"] == str(everything.deal.id)
    assert (found["budget"][0]["name"], found["budget"][0]["detail"]) == ("Bakery care", "Bakery")
    assert (found["expense"][0]["name"], found["expense"][0]["detail"]) == ("Photos of the shop", "EXP-0900")
    assert (found["invoice"][0]["name"], found["invoice"][0]["detail"]) == ("INV-0001", "Bakery")
    [row] = [row for row in person["booking"] if row["id"] == str(booking.id)]
    assert row == {
        **{"id": str(booking.id), "name": "Mia Diaz", "detail": "", "workspace__slug": "northside"},
        **{"first_day": str(booking.first_day), "last_day": str(booking.last_day)},
        "person_id": str(booking.user_id),
    }
    assert set(person["time_off"][0]) == set(row)


def test_no_amounts_notes_or_private_names(admin, everything):
    text = json.dumps([search(admin, "bakery"), search(admin, "mia di")])
    assert [word for word in (*SECRETS, "4000.00", "250.00", "10000.00", "sick", "Sick") if word in text] == []


def test_other_workspace(admin, everything, elsewhere):
    for row in (elsewhere.client, elsewhere.deal, elsewhere.invoice):
        assert str(row.id) not in json.dumps(search(admin, "bakery"))
    sven = Person(elsewhere.owner, "/api/workspaces/northside")
    assert search(sven, "bakery") == {}


def test_guests_and_people_who_left_find_no_records(ws, person, everything):
    guest = person(role=5, projects=[everything.shop])
    left = UserFactory()
    WorkspaceMemberFactory(workspace=ws, member=left, role=20, is_active=False)
    assert search(guest, "bakery") == search(Person(left), "bakery") == {}


@pytest.mark.parametrize(
    "module, gone",
    [
        ("clients", {"client", "contact"}),
        ("sales", {"deal", "proposal"}),
        ("billing", {"invoice"}),
        ("planning", {"booking"}),
        ("time_off", {"time_off"}),
        # Billing and Sales need it
        ("budgets", {"budget", "expense", "deal", "proposal", "invoice"}),
    ],
)
def test_a_module_that_is_off_has_no_key(admin, ws, everything, module, gone):
    turn_off(ws, module)
    assert set(search(admin, "bakery")) == RECORDS - gone


def test_the_budget_of_a_deal_is_no_budget(admin, everything):
    assert ids(search(admin, "bakery website")["budget"]) == []


def test_an_invoice_with_a_budget_of_someone_else_stays_hidden(admin, mia, everything):
    other = admin.make_budget(client_id=str(everything.client.id))
    InvoiceLine.all_objects.bulk_create([InvoiceLine(invoice=everything.invoice, budget_id=other["id"], amount=1)])
    assert len(search(admin, "INV-0001")["invoice"]) == 1
    assert search(mia, "INV-0001")["invoice"] == []


def test_maybe_bookings_follow_the_plan(ws, admin, no_money, everything):
    Booking.objects.filter(pk=everything.booking.pk).update(is_firm=False)
    assert ids(search(no_money, "mia di")["booking"]) == [str(everything.booking.id)]
    PlanSettings.objects.update_or_create(workspace=ws, defaults={"shows_maybe": False})
    assert search(no_money, "mia di")["booking"] == []
    assert str(everything.booking.id) in ids(search(admin, "mia di")["booking"])


def test_bookings_on_a_private_project_and_of_the_past(ws, admin, no_money, everything):
    placeholder = Placeholder.objects.create(workspace=ws, name="Mia Dixon")
    days = {"first_day": today_in(ws), "last_day": today_in(ws)}
    planned = Booking.objects.create(workspace=ws, project=everything.shop, placeholder=placeholder, **days)
    assert set(ids(search(no_money, "mia di")["booking"])) == {str(planned.id), str(everything.booking.id)}
    assert str(everything.secret_booking.id) in ids(search(admin, "mia di")["booking"])
    before = {"first_day": today_in(ws) - timedelta(days=9), "last_day": today_in(ws) - timedelta(days=8)}
    Booking.objects.update(**before)
    TimeOff.objects.update(**before)
    found = search(admin, "mia di")
    assert (found["booking"], found["time_off"]) == ([], [])


def test_odd_words(admin, everything):
    assert search(admin, "a") == search(admin, "") == search(admin, "%20%20") == {}
    for text in ("%25", "%25%25", "__", "\\\\"):
        assert all(rows == [] for rows in search(admin, text).values()), text
    assert search(admin, "%00", entities="deal") == {}
    assert len(search(admin, "bakery%00", entities="deal")["deal"]) == 1
    assert all(rows == [] for rows in search(admin, "bakery" * 90).values())
    assert ids(search(admin, "%20bakery%20")["client"]) == [str(everything.client.id)]


def test_eight_at_most(admin, make_client, everything):
    for number in range(10):
        make_client(f"Bakery {number}")
    names = [row["name"] for row in search(admin, "bakery")["client"]]
    assert names == ["Bakery", *(f"Bakery {number}" for number in range(7))]


def test_only_when_the_whole_workspace_is_searched_and_only_what_is_asked(admin, everything):
    assert search(admin, "bakery", workspace_search="false") == {}
    assert set(search(admin, "bakery", entities="deal")) == {"deal"}
    assert set(search(admin, "bakery", entities="project")) == set()


def test_one_line_per_deal_shows_its_newest_proposal(admin, everything, version_of):
    version_of(everything.deal, 2, title="Bakery again")
    assert [row["name"] for row in search(admin, "bakery")["proposal"]] == ["Bakery again"]


def test_as_many_queries_with_many_rows(admin, everything, make_client):
    with CaptureQueriesContext(connection) as few:
        search(admin, "bakery")
    for number in range(6):
        make_client(f"Bakery {number}")
    with CaptureQueriesContext(connection) as many:
        search(admin, "bakery")
    assert len(many) == len(few)
