# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""A name on a draft that the client may not read anymore: it goes, and whoever sends it looks again."""

import json

import pytest

from plane.bgtasks.invoice_task import send_scheduled_invoices
from plane.db.models import BillingSettings, ClientWorkItem, Invoice, Issue, Notification, RecordActivity
from plane.tests.contract.app.billing.conftest import HOUR, sending, sent
from plane.tests.contract.app.billing.test_budget_invoiced import HOURS, Books
from plane.tests.contract.app.billing.test_credit_notes import fix
from plane.tests.contract.app.billing.test_drafts import amounts, change, get, make, pick
from plane.tests.contract.app.billing.test_portal_invoices import follow_link, token_of

pytestmark = [pytest.mark.contract, pytest.mark.django_db]

SECRET = "Replace their CTO plan"
RENAMED = "A name on it isn't for this client anymore, so we changed that line. Check it, and send it again."


@pytest.fixture
def books(admin, item):
    return Books(admin, item)


@pytest.fixture
def by_item(books, admin, bakery, ready, item):
    """A line with the name of a work item the client can open."""
    Issue.objects.filter(pk=item.pk).update(name=SECRET)
    ClientWorkItem.objects.create(issue=item, project=item.project, company=bakery, is_shared=True)
    books.budget(HOURS).work(2 * HOUR)
    return make(admin, bakery, pick(books, group_by="work_item"))


@pytest.fixture
def by_person(books, admin, bakery, ready):
    BillingSettings.objects.update(names_people=True)
    books.budget(HOURS).work(2 * HOUR)
    return make(admin, bakery, pick(books, group_by="person"))


def unshare():
    ClientWorkItem.objects.update(is_shared=False)


def names_off():
    BillingSettings.objects.update(names_people=False)


CASES = {"by_item": (SECRET, unshare, "Other work"), "by_person": ("Tess Hill", names_off, "Design")}


@pytest.fixture(params=CASES)
def case(request):
    """A draft with a name on it, that name, how it's hidden, and what's there afterwards."""
    draft, (name, hide, text) = request.getfixturevalue(request.param), CASES[request.param]
    assert amounts(draft) == [(name, "200.00")]
    return draft, name, hide, text


def test_the_draft_says_something_else(case, admin):
    draft, name, hide, text = case
    hide()
    found = get(admin, draft)
    assert amounts(found) == [(text, "200.00")] and found["content"]["lines"][0]["text"] == text
    assert name not in json.dumps([found["content"], found["lines"]], default=str)


def test_whoever_sends_it_looks_again(case, admin):
    draft, name, hide, text = case
    hide()
    answer = sending(admin, draft)
    assert (answer.status_code, answer.data["code"], answer.data["about"]) == (409, "changed", "names")
    assert answer.data["error"] == RENAMED
    assert Invoice.objects.get().number == ""
    newest = answer.data["invoice"]
    assert (amounts(newest), newest["version"]) == ([(text, "200.00")], draft["version"] + 1)
    sent(admin, newest)
    read = follow_link(token_of(draft)).data
    assert read["content"]["lines"][0]["text"] == text and name not in json.dumps(read, default=str)


def test_a_planned_one_is_a_draft_again(case, admin, clock, django_capture_on_commit_callbacks, monkeypatch):
    draft, _, hide, text = case
    told = []
    monkeypatch.setattr("plane.utils.notify.send_record_emails.delay", lambda *args, **email: told.append(email))
    sent(admin, draft, send_on="2026-12-28")
    hide()
    clock("2026-12-28T10:05")
    with django_capture_on_commit_callbacks(execute=True):
        send_scheduled_invoices()
    found = get(admin, draft)
    assert (found["state"], found["number"], amounts(found)) == ("draft", "", [(text, "200.00")])
    assert Notification.objects.get(title="invoices.notify.not_sent").receiver == admin.user
    assert told[0]["body"].startswith("A name on it isn't for this client anymore, so it didn't go out this morning.")
    sent(admin, found)


def test_planning_one_looks_again_too(case, admin):
    draft, _, hide, _ = case
    hide()
    answer = sending(admin, draft, send_on="2026-12-28")
    assert (answer.status_code, answer.data["about"]) == (409, "names")
    assert sent(admin, answer.data["invoice"], send_on="2026-12-28")["state"] == "scheduled"


def test_what_someone_typed_stays(case, admin):
    draft, _, hide, _ = case
    draft = change(admin, draft, f"lines/{draft['lines'][0]['id']}/", text="Your new homepage")
    hide()
    assert amounts(get(admin, draft)) == [("Your new homepage", "200.00")]
    assert sent(admin, draft)["content"]["lines"][0]["text"] == "Your new homepage"


def test_saving_the_same_text_is_not_typing(case, admin):
    draft, name, hide, text = case
    draft = change(admin, draft, f"lines/{draft['lines'][0]['id']}/", text=name)
    hide()
    assert amounts(get(admin, draft)) == [(text, "200.00")]


def test_a_fix_leaves_it_out(case, admin):
    draft, name, hide, text = case
    invoice = sent(admin, draft)
    hide()
    fixed = fix(admin, invoice)
    assert amounts(fixed) == [(text, "200.00")]
    sent(admin, sending(admin, fixed).data["invoice"])
    lines = Invoice.objects.get(pk=fixed["id"]).content["lines"]
    assert name not in json.dumps(lines)
    # What went out before stays as it was
    assert get(admin, invoice)["lines"][0]["text"] == name


def test_the_month_stays_with_the_line(admin, item, clock, bakery, ready):
    from plane.tests.contract.app.billing.test_invoice_month import CARE, Retainer

    clock("2026-07-15T10:00")
    care = Retainer(admin, item).start({**CARE, "quantity": "1"})
    Issue.objects.filter(pk=item.pk).update(name=SECRET)
    ClientWorkItem.objects.create(issue=item, project=item.project, company=bakery, is_shared=True)
    care.work(3, "06-10")
    draft = make(admin, bakery, {**care.pick("06"), "group_by": "work_item"})
    assert [line["text"] for line in draft["lines"]] == ["Care, June 2026", f"{SECRET}, June 2026"]
    unshare()
    assert [line["text"] for line in get(admin, draft)["lines"]] == ["Care, June 2026", "Other work, June 2026"]


def test_the_history_says_so(by_item, admin):
    unshare()
    sending(admin, by_item)
    row = RecordActivity.objects.get(record_type="invoice", field="line_text")
    assert (row.actor, row.new_value) == (admin.user, "Other work")
