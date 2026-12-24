# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""The list of hours that goes along with an invoice. It follows what the client may see of each budget."""

import json

import pytest
from django.utils import timezone

from plane.db.models import Budget, ClientWorkItem, TimeEntry
from plane.tests.contract.app.billing.conftest import HOUR, sent
from plane.tests.contract.app.billing.test_budget_invoiced import CEILING, FIXED, HOURS, Books
from plane.tests.contract.app.billing.test_credit_notes import credited, fix
from plane.tests.contract.app.billing.test_drafts import change, get, make, pick
from plane.tests.contract.app.billing.test_portal_invoices import follow_link, token_of

pytestmark = [pytest.mark.contract, pytest.mark.django_db]


@pytest.fixture
def books(admin, item):
    return Books(admin, item)


def hours(invoice):
    return invoice["content"]["hours"]


def share(item, client):
    """The client can open this work item in their portal."""
    ClientWorkItem.objects.create(issue=item, project=item.project, company=client, is_shared=True)


def sees(books, **fields):
    Budget.objects.filter(pk=books.line.budget_id).update(**{"client_sees": "hours", **fields})


def test_the_list_adds_up_to_the_lines(books, admin, bakery, ready):
    books.budget(CEILING)
    for day, number in enumerate((38, 5, 9), start=1):
        books.work(number * HOUR, day=day)
    sees(books)
    draft = make(admin, bakery, pick(books))
    other = {"text": "Other work"}
    assert hours(draft) == [
        {"date": "2026-12-01", "minutes": 38 * HOUR, **other},
        # The hours at the ceiling are cut there
        {"date": "2026-12-02", "minutes": 2 * HOUR, **other},
    ]
    draft = change(admin, draft, "over/", "post", service_id=str(books.line.id))
    # With the rest billed too, each entry is there once
    assert [row["minutes"] for row in hours(draft)] == [38 * HOUR, 5 * HOUR, 9 * HOUR]
    assert sum(row["minutes"] for row in hours(draft)) == sum(line["minutes"] for line in draft["lines"]) == 3120


def test_never_behind_a_fixed_price(books, admin, bakery, ready):
    books.budget(FIXED).work(3 * HOUR)
    sees(books)
    draft = make(admin, bakery, pick(books, [{"key": "part", "amount": "2000"}]))
    assert hours(draft) is None
    assert hours(change(admin, draft, shows_hours=True)) is None


def test_names_notes_and_other_work(books, admin, bakery, ready, item, make_item, web):
    shared = make_item(web)
    type(shared).objects.filter(pk=shared.pk).update(name="New menu")
    share(shared, bakery)
    books.budget(HOURS)
    first = books.work(HOUR)
    TimeEntry.objects.filter(pk=first.pk).update(note="Client is slow", work_item="WEB-1 Secret plan")
    second = books.work(HOUR, day=2)
    sees(books)
    TimeEntry.objects.filter(pk=second.pk).update(issue=shared, note="Drew it", note_shared_with=bakery)
    draft = make(admin, bakery, pick(books))
    assert hours(draft) == [
        {"date": "2026-12-01", "text": "Other work", "minutes": 60},
        {"date": "2026-12-02", "text": "New menu", "minutes": 60},
    ]
    sees(books, client_sees_names=True, notes_shared_since=second.created_at)
    [old, new] = hours(get(admin, draft))
    # The first note was written before notes were shared
    assert (old["person"], old["note"], new["person"], new["note"]) == ("Tess Hill", "", "Tess Hill", "Drew it")
    assert "Secret plan" not in json.dumps(hours(get(admin, draft)))
    # Whoever wrote this one didn't know that the client reads it
    TimeEntry.objects.filter(pk=second.pk).update(note_shared_with=None)
    assert hours(get(admin, draft))[1]["note"] == ""


def test_two_budgets_one_shares(books, admin, bakery, ready, item):
    books.budget(HOURS).work(HOUR)
    sees(books, client_sees_names=True, notes_shared_since=timezone.now())
    private = Books(admin, item)
    private.budget(HOURS, name="Care").work(2 * HOUR, day=2)
    # Left over from when it was shared
    sees(private, client_sees="nothing", client_sees_names=True, notes_shared_since=timezone.now())
    draft = make(admin, bakery, pick(books), pick(private))
    assert hours(draft) is None
    [shown, hidden] = hours(change(admin, draft, shows_hours=True))
    assert set(shown) == {"date", "text", "minutes", "person", "note"}
    assert set(hidden) == {"date", "text", "minutes"}


def test_switched_off(books, admin, bakery, ready):
    books.budget(HOURS).work(HOUR)
    draft = make(admin, bakery, pick(books))
    # The client sees nothing of this budget
    assert hours(draft) is None
    sees(books)
    assert len(hours(get(admin, draft))) == 1
    assert hours(change(admin, draft, shows_hours=False)) is None


def test_frozen_with_the_invoice(books, admin, bakery, ready):
    entry = books.budget(HOURS).work(HOUR)
    sees(books, client_sees_names=True, notes_shared_since=entry.created_at)
    TimeEntry.objects.filter(pk=entry.pk).update(note="Drew it", note_shared_with=bakery)
    invoice = sent(admin, make(admin, bakery, pick(books)))
    before = hours(invoice)
    assert before[0]["note"] == "Drew it"
    TimeEntry.objects.filter(pk=entry.pk).update(note="Something else")
    sees(books, client_sees="nothing")
    assert hours(get(admin, invoice)) == before
    assert hours(follow_link(token_of(invoice)).data) == before


def test_credit_notes_and_fixes(books, admin, bakery, ready):
    books.budget(HOURS).work(HOUR)
    sees(books)
    invoice = sent(admin, make(admin, bakery, pick(books)))
    draft = fix(admin, invoice)
    assert hours(draft) == hours(invoice)
    admin.ok("delete", f"invoices/{draft['id']}/")
    # A credit note is about an invoice that has the list already
    assert hours(credited(admin, invoice, bill_again=True)) is None
