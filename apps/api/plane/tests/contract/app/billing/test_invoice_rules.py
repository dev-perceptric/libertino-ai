# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Rules about invoices: what starts them, who hears about it, and that no rule sends one."""

import pytest

from plane.celery import app as celery_app
from plane.db.models import AutomationRun, Budget, ClientCompanyProject, Invoice
from plane.tests.contract.app.automations.helpers import add_rule, event, only, tell, when
from plane.tests.contract.app.automations.test_recipes import filled
from plane.tests.contract.app.billing.conftest import HOUR, sent
from plane.tests.contract.app.billing.test_budget_invoiced import HOURS, Books
from plane.tests.contract.app.billing.test_drafts import make, pick
from plane.tests.contract.app.billing.test_portal_invoices import follow_link, token_of
from plane.tests.factories import UserFactory, WorkspaceFactory, WorkspaceMemberFactory
from plane.utils.automations import parts
from plane.utils.automations.engine import on_event
from plane.utils.modules import turn_off, turn_on

pytestmark = [pytest.mark.contract, pytest.mark.django_db]

TEXT = "{number} for {client}, due {due_date}, {total}"


@pytest.fixture(autouse=True)
def _rules_on(ws, monkeypatch):
    turn_on(ws, "automations")
    monkeypatch.setattr(celery_app.conf, "task_always_eager", True)


@pytest.fixture
def told(monkeypatch):
    """Everyone who was told something, and what."""
    messages = []

    def notify(receivers, *, params, **_):
        messages.extend((user.id, params["text"]) for user in receivers)

    monkeypatch.setattr("plane.utils.automations.notices.notify", notify)
    return messages


@pytest.fixture
def books(admin, item):
    return Books(admin, item)


@pytest.fixture
def live_events(django_capture_on_commit_callbacks):
    return lambda: django_capture_on_commit_callbacks(execute=True)


def test_a_rule_hears_each_event_once(books, admin, bakery, ready, ws, told, live_events):
    for verb in ("created", "sent", "opened"):
        add_rule(admin.user, ws, f"invoice.{verb}", [tell("invoice_owner", text=verb)])
    books.budget(HOURS).work(HOUR)
    with live_events():
        draft = make(admin, bakery, pick(books))
    assert [text for _, text in told] == ["created"]
    with live_events():
        invoice = sent(admin, draft)
    assert [text for _, text in told] == ["created", "sent"]
    for _ in range(2):
        with live_events():
            follow_link(token_of(invoice), "opened/", "post")
    assert told == [(admin.user.id, verb) for verb in ("created", "sent", "opened")]


@pytest.fixture
def fire(live_events):
    """Something happened to an invoice."""

    def go(verb, invoice):
        with live_events():
            on_event(event("invoice", verb, invoice))

    return go


@pytest.fixture
def invoice(books, admin, bakery, ready):
    books.budget(HOURS).work(10 * HOUR)
    return Invoice.objects.get(pk=sent(admin, make(admin, bakery, pick(books)))["id"])


def test_only_who_can_open_it_is_told(invoice, books, admin, person, web, ws, told, fire):
    own, other, none = person(money="own", projects=[web]), person(money="own", projects=[web]), person(projects=[web])
    everything, guest = person(money="all"), person(role=5, projects=[web]).user
    Budget.objects.filter(pk=books.line.budget_id).update(owner=own.user)
    people = [someone.user for someone in (admin, own, other, none, everything)]
    add_rule(admin.user, ws, "invoice.opened", [tell(*people, text="{number}")])
    fire("opened", invoice)
    assert {user_id for user_id, _ in told} == {admin.user.id, own.user.id, everything.user.id}
    about = parts.abouts("northside")["invoice"]
    for user in [*people, guest]:
        can_open = Invoice.readable_by(user, "northside").exists()
        assert (user.id in about.readers(invoice, [user.id], "northside")) is can_open
        assert about.rows(user, "northside").exists() is can_open


def test_someone_with_part_of_the_budgets(books, admin, item, bakery, ready, person, web):
    own = person(money="own", projects=[web])
    second = Books(admin, item)
    books.budget(HOURS).work(HOUR)
    second.budget(HOURS, name="Care").work(HOUR)
    Budget.objects.filter(pk=books.line.budget_id).update(owner=own.user)
    both = Invoice.objects.get(pk=make(admin, bakery, pick(books), pick(second))["id"])
    typed = Invoice.objects.get(pk=make(admin, bakery)["id"])
    about = parts.abouts("northside")["invoice"]
    for one in (both, typed):
        assert about.readers(one, [own.user.id, admin.user.id], "northside") == {admin.user.id}


def test_amounts_only_for_who_sees_everything(invoice, books, admin, person, web, ws, told, fire):
    own = person(money="own", projects=[web])
    Budget.objects.filter(pk=books.line.budget_id).update(owner=own.user)
    add_rule(admin.user, ws, "invoice.sent", [tell(admin.user, own.user, text=TEXT)])
    fire("sent", invoice)
    start = "INV-0001 for Bakery, due 21 Jan 2027, "
    assert dict(told) == {admin.user.id: f"{start}$1,000.00", own.user.id: start}


def test_what_a_rule_can_look_at(invoice, admin, bakery, ws, told, web, make_client, fire):
    other = make_client("Lumen")
    rules = [
        (("client", "is", [str(bakery.id)]), True),
        (("client", "is", [str(other.id)]), False),
        (("invoice_kind", "is", ["invoice"]), True),
        (("invoice_kind", "is", ["credit_note"]), False),
        (("invoice_state", "is", ["sent"]), True),
        (("due_date", "less", "2027-01-22"), True),
        (("date", "less", "2026-12-22"), False),
        (("total", "more", 999.5), True),
        (("total", "more", 1000), False),
    ]
    for number, (condition, _) in enumerate(rules):
        rule = {"conditions": only(when(*condition)), "name": str(number)}
        add_rule(admin.user, ws, "invoice.sent", [tell("invoice_owner", text=str(number))], **rule)
    fire("sent", invoice)
    assert {int(text) for _, text in told} == {number for number, (_, runs) in enumerate(rules) if runs}


def test_rules_of_one_project(invoice, admin, ws, web, make_project, told, bakery, fire):
    # It's about the projects of its budgets, and this is only another project of the client
    care = make_project("CARE")
    ClientCompanyProject.objects.create(company=bakery, project=care)
    add_rule(admin.user, ws, "invoice.sent", [tell("invoice_owner", text="here")], projects=[web])
    add_rule(admin.user, ws, "invoice.sent", [tell("invoice_owner", text="elsewhere")], projects=[care])
    fire("sent", invoice)
    assert [text for _, text in told] == ["here"]


def test_another_workspace(invoice, admin, ws, told, fire):
    owner = UserFactory()
    other = WorkspaceFactory(name="Elsewhere", slug="elsewhere", owner=owner)
    WorkspaceMemberFactory(workspace=other, member=owner, role=20)
    for module in ("billing", "automations"):
        turn_on(other, module)
    add_rule(owner, other, "invoice.sent", [tell("invoice_owner", text="theirs")])
    fire("sent", invoice)
    assert told == []
    about = parts.abouts("elsewhere")["invoice"]
    assert not about.rows(owner, "elsewhere").exists()
    assert about.readers(invoice, [owner.id], "elsewhere") == set()


def test_nothing_with_billing_off(invoice, admin, ws, told, fire):
    add_rule(admin.user, ws, "invoice.sent", [tell("invoice_owner")])
    turn_off(ws, "billing")
    fire("sent", invoice)
    assert told == [] and not AutomationRun.objects.filter(state="done").exists()
    assert "invoice" not in parts.abouts("northside")
    offered = admin.ok("get", "automations/options/")
    assert not [trigger for trigger in offered["triggers"] if trigger["about"] == "invoice"]


def test_no_action_sends_an_invoice(invoice, admin):
    offered = admin.ok("get", "automations/options/")
    found = [trigger for trigger in offered["triggers"] if trigger["about"] == "invoice"]
    assert [trigger["key"] for trigger in found] == ["invoice.created", "invoice.sent", "invoice.opened"]
    assert {action for trigger in found for action in trigger["actions"]} == {"tell", "make_work_item"}


def test_a_ready_made_rule(invoice, admin, told, fire):
    recipes = admin.ok("get", "automation-recipes/")["recipes"]
    [recipe] = [row for row in recipes if row["key"] == "invoice_opened"]
    rule = filled(recipe, {})
    rule["actions"][0]["text"] = "{client} opened invoice {number}."
    body = {**rule, "name": "Opened", "is_everywhere": True, "recipe": "invoice_opened", "state": "on"}
    saved = admin.ok("post", "automations/", body)
    assert (saved["missing"], saved["warnings"], saved["state"]) == ([], [], "on")
    fire("opened", invoice)
    assert told == [(admin.user.id, "Bakery opened invoice INV-0001.")]
