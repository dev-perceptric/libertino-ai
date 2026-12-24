# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Who may bring something back: whoever may delete it, in this workspace, with the module turned on."""

import json

import pytest

from plane.db.models import ClientContact, Deal, Expense, Proposal
from plane.tests.contract.app.budget.conftest import Person
from plane.tests.contract.app.reach.records import COST, HIDDEN, NOTE, RATE
from plane.tests.deals import HOURS, offer
from plane.utils.modules import turn_off

pytestmark = [pytest.mark.contract, pytest.mark.django_db]

TYPES = ["client", "client_contact", "deal", "proposal", "budget", "expense", "booking"]


@pytest.fixture
def gone(admin, ws, mia, everything, make_client, make_contact, version_of):
    """One of each that was deleted, all of them Mia's. By type, the id in the list."""
    lumen = make_client("Lumen", note=NOTE, hourly_rate=RATE)
    ann = make_contact(everything.client, "Zoe Late", note=NOTE)
    pitch = offer(HOURS, name="Pitch", client=everything.client, owner=mia.user)
    draft = version_of(everything.deal, version=2)
    plan = mia.make_budget([{"name": "Design", "price": "100"}], name="Plan", project_id=str(everything.shop.id))
    paths = {
        **{"client": f"clients/{lumen.id}/", "client_contact": f"contacts/{ann.id}/", "deal": f"deals/{pitch.id}/"},
        **{"proposal": f"proposals/{draft.id}/", "budget": f"budgets/{plan['id']}/"},
        "expense": f"expenses/{everything.expense.id}/",
        "booking": f"bookings/{everything.booking.id}/?version={everything.booking.stamp}",
    }
    for path in paths.values():
        admin.ok("delete", path)
    rows = {row["record_type"]: row["id"] for row in admin.ok("get", "deleted/")["results"]}
    assert set(rows) == set(paths) == set(TYPES)
    return rows


def types_of(person):
    return {row["record_type"] for row in person.ok("get", "deleted/")["results"]}


def test_who_sees_what(admin, gone, mia, noor, no_money, person, everything):
    runs = person(projects=[everything.shop], project_role=20, name="Rosa")
    everything_seen = person(money="all", name="Alma")
    assert types_of(admin) == set(TYPES)
    # Her own deal, the draft of her deal, her budget and her expense. She can't book others
    assert types_of(mia) == {"deal", "proposal", "budget", "expense"}
    assert types_of(noor) == set()
    assert types_of(no_money) == set()
    assert types_of(runs) == {"booking"}
    assert types_of(everything_seen) == {"budget", "expense"}


def test_who_doesnt_see_it_cant_restore_it(admin, gone, noor, no_money, mia):
    for person in (noor, no_money):
        for record_type, row_id in gone.items():
            assert person.call("post", f"deleted/{row_id}/restore/").status_code == 404, record_type
    for record_type in ("client", "client_contact", "booking"):
        assert mia.call("post", f"deleted/{gone[record_type]}/restore/").status_code == 404
    assert types_of(admin) == set(TYPES)


@pytest.mark.parametrize("record_type", TYPES)
def test_who_sees_it_can(record_type, gone, admin, mia):
    person = mia if record_type in ("deal", "proposal", "budget", "expense") else admin
    answer = person.ok("post", f"deleted/{gone[record_type]}/restore/")
    assert (answer["record_type"], answer["left_out"]) == (record_type, 0)
    assert record_type not in types_of(admin)
    assert admin.call("post", f"deleted/{gone[record_type]}/restore/").status_code in (404, 409)


def test_guests_and_other_workspaces(gone, person, elsewhere, admin, everything):
    guest = person(role=5, projects=[everything.shop], name="Gus")
    sven = Person(elsewhere.owner, "/api/workspaces/southside")
    olga = Person(elsewhere.owner)
    for reader in (guest, olga):
        assert reader.call("get", "deleted/").status_code == 403
        for row_id in gone.values():
            assert reader.call("post", f"deleted/{row_id}/restore/").status_code == 403
    assert sven.ok("get", "deleted/") == {"results": [], "total": 0}
    for row_id in gone.values():
        assert sven.call("post", f"deleted/{row_id}/restore/").status_code == 404
    assert types_of(admin) == set(TYPES)


@pytest.mark.parametrize(
    "module, hidden",
    [
        ("sales", {"deal", "proposal"}),
        ("planning", {"booking"}),
        ("billing", set()),
        ("time_off", set()),
    ],
)
def test_a_module_that_is_off(module, hidden, gone, admin, ws):
    turn_off(ws, module)
    assert types_of(admin) == set(TYPES) - hidden
    for record_type in hidden:
        assert admin.call("post", f"deleted/{gone[record_type]}/restore/").status_code == 404


def test_nothing_secret_is_in_the_list(gone, admin, mia):
    for person in (admin, mia):
        text = json.dumps(person.ok("get", "deleted/"), default=str)
        for secret in (NOTE, HIDDEN, RATE, COST, "250.00", "300.00", "/p/", "/i/", "link-", "invitation-", "token"):
            assert secret not in text, secret


def test_a_booking_in_a_private_project(admin, person, everything):
    """Whoever doesn't know the project doesn't see that something was planned there."""
    booking = everything.secret_booking
    admin.ok("delete", f"bookings/{booking.id}/?version={booking.stamp}")
    runs = person(projects=[everything.shop], project_role=20, name="Rosa")
    assert types_of(runs) == set()
    [row] = admin.ok("get", "deleted/")["results"]
    assert runs.call("post", f"deleted/{row['id']}/restore/").status_code == 404


def test_a_deal_that_changed_hands(admin, gone, mia, noor):
    """The rule looks at the deal as it is, not at who deleted it."""
    Deal.all_objects.filter(name="Pitch").update(owner=noor.user)
    assert "deal" not in types_of(mia)
    assert types_of(noor) == {"deal"}


def test_only_the_deleted(admin, everything):
    for record in (everything.contact, everything.deal, everything.expense, everything.booking):
        assert admin.call("post", f"deleted/{record.id}/restore/").status_code == 404
    assert ClientContact.objects.count() and Expense.objects.count() and Proposal.objects.count()
