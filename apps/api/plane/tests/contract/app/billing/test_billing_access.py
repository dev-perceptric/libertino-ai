# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Every address of billing, for everyone who shouldn't get in, and every id a body takes, from somewhere else."""

import json
from datetime import date
from uuid import uuid4

import pytest
from django.db import transaction

from plane.app.urls.billing import urlpatterns
from plane.db.models import (
    BillingSettings,
    Budget,
    ClientContact,
    Invoice,
    InvoiceEmail,
    InvoiceExport,
    InvoiceLine,
    InvoiceReminder,
    InvoiceTime,
    Payment,
    PaymentAccount,
    PaymentPlanPart,
    RecordActivity,
    ReminderPlan,
    TaxRate,
)
from plane.tests.contract.app.billing.conftest import HOUR, IBAN, sent
from plane.tests.contract.app.billing.test_budget_invoiced import HOURS, Books
from plane.tests.contract.app.billing.test_drafts import get, make, pick
from plane.tests.contract.app.billing.test_portal_invoices import attach, file_links  # noqa: F401 -- a fixture
from plane.tests.contract.app.budget.conftest import Person
from plane.tests.factories import (
    ProjectFactory,
    ProjectMemberFactory,
    UserFactory,
    WorkspaceFactory,
    WorkspaceMemberFactory,
)
from plane.utils.modules import turn_on
from plane.utils.payments import add_payment

pytestmark = [pytest.mark.contract, pytest.mark.django_db]

MONEY = ("4321.00", "43.21", IBAN, "Northside BV")


@pytest.fixture
def scene(admin, item, bakery, ready, ws, account):
    """A draft, one that was sent, a tax rate, and a Stripe account."""
    books = Books(admin, item)
    books.budget({**HOURS, "price": "43.21"}).work(100 * HOUR)
    first = sent(admin, make(admin, bakery, pick(books)))
    books.work(HOUR, day=2)
    draft = make(admin, bakery, pick(books))
    books.work(HOUR, day=3)
    rate = TaxRate.objects.create(workspace=ws, name="High", percent=21)
    file = attach(draft, ws)
    paid = add_payment(
        Invoice.objects.get(pk=first["id"]),
        **{"kind": "payment", "amount": 50, "date": date(2026, 12, 22), "how": "transfer", "by": admin.user},
    )
    found = {"books": books, "sent": first, "draft": draft, "rate": rate, "client": bakery, "file": file}
    days = {"first_day": date(2026, 12, 1), "last_day": date(2026, 12, 22)}
    export = InvoiceExport.objects.create(workspace=ws, made_by=admin.user, state="ready", asset=file, **days)
    web = str(item.project_id)
    site = admin.make_budget([{"name": "Website", "billing": "fixed", "price": "43.21"}], name="Site", project_id=web)
    plan = f"budgets/{site['id']}/lines/{site['lines'][0]['id']}/payment-plan/"
    part = admin.ok("put", plan, {"equal": 2})["parts"][0]["id"]
    planned = {"plan": plan, "click": f"budgets/{site['id']}/payment-plan-parts/{part}/draft/"}
    planned["firm"] = ReminderPlan.objects.create(workspace=ws, name="Firm", steps=[])
    planned["reminder"] = InvoiceReminder.objects.filter(invoice=first["id"]).latest("on")
    care = admin.make_retainer([{**HOURS, "price": "43.21"}], project_id=web, starts_on="2026-12-01")
    planned |= {"invoicing": f"budgets/{care['id']}/invoicing/", "period": care["period"]["id"]}
    return {**found, "paid": paid, "export": export, **planned}


def calls(scene):
    """Each address with each way to use it, and a body that would work."""
    draft, books, client = scene["draft"], scene["books"], str(scene["client"].id)
    base, out = f"invoices/{draft['id']}/", f"invoices/{scene['sent']['id']}/"
    line, version = f"{base}lines/{draft['lines'][0]['id']}/", {"version": draft["version"]}
    rate, credited = f"tax-rates/{scene['rate'].id}/", {"line_id": scene["sent"]["lines"][0]["id"]}
    send = {**version, "total": draft["total"], "emails": ["books@bakery.test"]}
    row = {"client_id": client, "currency": "USD", "budget_ids": [str(books.line.budget_id)]}
    upload = {"name": "Terms.pdf", "type": "application/pdf", "size": 10}
    typed = {"kind": "payment", "amount": "1.00", "date": "2026-12-22", "how": "cash"}
    payment = f"{out}payments/{scene['paid'].id}/"
    step = {"days": 2, "subject": "Mine", "text": "Mine"}
    bank_line = {"date": "2026-12-22", "amount": "4321.00", "text": scene["sent"]["number"]}
    return [
        ("get", "billing-settings/", None),
        ("patch", "billing-settings/", {"legal_name": "Mine"}),
        ("get", "tax-rates/", None),
        ("post", "tax-rates/", {"name": "Mine", "percent": "1"}),
        ("patch", rate, {"name": "Mine"}),
        ("delete", rate, None),
        ("get", f"clients/{client}/billing/", None),
        ("patch", f"clients/{client}/billing/", {"legal_name": "Mine"}),
        ("get", f"invoices/choices/?client={client}", None),
        ("get", "invoices/ready/", None),
        ("post", "invoices/drafts/", {"until": "2026-12-22", "clients": [row]}),
        ("get", "invoices/", None),
        ("post", "invoices/", {"client_id": client, "currency": "USD", "budgets": [pick(books)]}),
        ("get", base, None),
        ("get", out, None),
        ("patch", base, {**version, "note": "Mine"}),
        ("delete", base, None),
        ("post", f"{base}lines/", {**version, "text": "Mine", "quantity": "1", "price": "1"}),
        ("patch", line, {**version, "text": "Mine"}),
        ("delete", line, version),
        ("post", f"{base}order/", {**version, "line_ids": [draft["lines"][0]["id"]]}),
        ("post", f"{base}group/", {**version, "budget_id": str(books.line.budget_id), "by": "week"}),
        ("post", f"{base}over/", {**version, "service_id": str(books.line.id)}),
        ("post", f"{base}files/", upload),
        ("get", f"{base}files/{scene['file'].id}/", None),
        ("patch", f"{base}files/{scene['file'].id}/", None),
        ("delete", f"{base}files/{scene['file'].id}/", None),
        ("get", f"{base}pdf/", None),
        ("get", f"{out}pdf/", None),
        ("post", f"{base}send/", send),
        ("delete", f"{base}send/", None),
        ("post", f"{out}emails/", {"emails": ["mine@else.test"]}),
        ("post", f"{out}link/", None),
        ("post", f"{out}credit/", {"lines": [credited]}),
        ("post", f"{out}fix/", None),
        ("post", f"{base}seen/", version),
        ("get", f"{out}payments/", None),
        ("post", f"{out}payments/", typed),
        ("patch", payment, {"amount": "1.00"}),
        ("delete", payment, None),
        ("post", f"{payment}answer/", {"answer": "to_pay"}),
        ("post", f"{out}use-credit/", {"amount": "1.00"}),
        ("get", "invoices/totals/", None),
        ("post", "invoice-exports/", {"from": "2026-12-01", "to": "2026-12-31"}),
        ("get", f"invoice-exports/{scene['export'].id}/", None),
        ("get", f"invoice-exports/{scene['export'].id}/file/", None),
        ("post", "payments/match/", {"currency": "USD", "lines": [bank_line]}),
        ("post", "payments/bulk/", {"payments": [{**bank_line, "invoice_id": scene["sent"]["id"], "line": bank_line}]}),
        ("get", "reminder-plans/", None),
        ("post", "reminder-plans/", {"name": "Mine", "steps": [step]}),
        ("patch", f"reminder-plans/{scene['firm'].id}/", {"name": "Mine"}),
        ("delete", f"reminder-plans/{scene['firm'].id}/", None),
        ("get", "reminders/waiting/", None),
        ("get", f"clients/{client}/reminders/", None),
        ("patch", f"clients/{client}/reminders/", {"gets_reminders": False}),
        ("get", f"{out}reminders/", None),
        ("post", f"{out}reminders/", {"action": "pause"}),
        ("post", f"{out}reminders/{scene['reminder'].id}/", {"action": "skip"}),
        ("get", scene["invoicing"], None),
        ("patch", scene["invoicing"], {"bills_at": "end", "bills_from": "2026-12-01"}),
        ("post", f"{scene['invoicing']}draft/", {"period_id": scene["period"]}),
        ("get", scene["plan"], None),
        ("put", scene["plan"], {"parts": [{"text": "All of it", "share": "100"}]}),
        ("delete", scene["plan"], None),
        ("post", scene["click"], None),
        ("get", "payment-account/", None),
        ("post", "payment-account/", None),
        ("patch", "payment-account/", {"allows_part": True}),
        ("delete", "payment-account/", None),
        ("post", "payment-account/check/", None),
    ]


TABLES = (
    *(Invoice, InvoiceLine, InvoiceTime, InvoiceEmail, Payment, TaxRate, BillingSettings, RecordActivity),
    PaymentAccount,
    InvoiceExport,
    PaymentPlanPart,
    ReminderPlan,
    InvoiceReminder,
)


def everything(slug="northside"):
    """All that billing holds in a workspace, as it is now."""

    def rows(table):
        path = {InvoiceLine: "invoice__", InvoiceTime: "line__invoice__", InvoiceEmail: "invoice__"}.get(table, "")
        return list(table.objects.filter(**{f"{path}workspace__slug": slug}).order_by("id").values())

    return json.dumps([rows(table) for table in TABLES], default=str)


def test_the_bodies_are_right(scene, admin):
    """An admin can do each of these, so whoever is refused below is refused for who they are."""
    base = f"invoices/{scene['draft']['id']}/"
    # The file is there already, and no hours are over a ceiling
    out = f"invoices/{scene['sent']['id']}/"
    not_now = {
        ("patch", f"{base}files/{scene['file'].id}/"): 404,
        ("post", f"{base}over/"): 400,
        # It's money that came in, and the client has no credit
        ("post", f"{out}payments/{scene['paid'].id}/answer/"): 400,
        ("post", f"{out}use-credit/"): 400,
    }
    for method, path, data in calls(scene):
        with transaction.atomic():
            answer = admin.call(method, path, data)
            expected = [not_now[method, path]] if (method, path) in not_now else [200, 201, 202, 204, 302]
            assert answer.status_code in expected, (method, path, answer.data)
            transaction.set_rollback(True)


def test_the_list_has_every_address(scene):
    """So a new address can't be forgotten here."""
    paths = [path.partition("?")[0] for _, path, _ in calls(scene)]
    for pattern in urlpatterns:
        known = [path for path in paths if pattern.resolve(f"workspaces/northside/{path}")]
        assert known, pattern.name
        view = pattern.callback.view_class
        ways = {way for way, path, _ in calls(scene) if path.partition("?")[0] in known}
        assert {way for way in ("get", "post", "patch", "put", "delete") if hasattr(view, way)} == ways, pattern.name


def test_someone_without_money(scene, person, web):
    before = everything()
    for someone in (person(projects=[web]), person(role=5, projects=[web])):
        for method, path, data in calls(scene):
            answer = someone.call(method, path, data)
            assert answer.status_code in (403, 404), (method, path, answer.status_code)
            text = answer.content.decode()
            assert not [secret for secret in MONEY if secret in text], (method, path)
    assert everything() == before


def test_someone_with_budgets_of_their_own(scene, person, web, admin):
    """None of these invoices are about their budgets."""
    own, before = person(money="own", projects=[web]), everything()
    # What they make themselves, and what they read to do so
    allowed = {
        "billing-settings/",
        "tax-rates/",
        f"clients/{scene['client'].id}/billing/",
        f"clients/{scene['client'].id}/reminders/",
        "reminder-plans/",
        "reminders/waiting/",
        "invoices/",
        "invoices/ready/",
        "invoices/totals/",
    }
    for method, path, data in calls(scene):
        answer = own.call(method, path, data)
        is_reading = method == "get" and path.partition("?")[0] in {*allowed, "invoices/choices/"}
        text = answer.content.decode()
        if is_reading:
            assert answer.status_code == 200, (path, answer.data)
        else:
            assert answer.status_code in (400, 403, 404), (method, path, answer.status_code)
        assert "4321.00" not in text and "43.21" not in text and IBAN not in text, (method, path)
    assert everything() == before


@pytest.fixture
def elsewhere(scene):
    """Another workspace with Billing on, and its admin."""
    owner = UserFactory()
    workspace = WorkspaceFactory(name="Elsewhere", slug="elsewhere", owner=owner)
    WorkspaceMemberFactory(workspace=workspace, member=owner, role=20)
    turn_on(workspace, "billing")
    project = ProjectFactory(workspace=workspace, name="Theirs", identifier="THR")
    ProjectMemberFactory(project=project, workspace=workspace, member=owner, role=20)
    return Person(owner, base="/api/workspaces/elsewhere")


def test_every_endpoint_with_another_workspace(scene, elsewhere, admin):
    before = everything()
    lists = {"billing-settings/", "tax-rates/", "invoices/", "invoices/ready/", "invoices/totals/", "payment-account/"}
    lists |= {"reminder-plans/", "reminders/waiting/"}
    for method, path, data in calls(scene):
        ours = Person(elsewhere.user).call(method, path, data)
        assert ours.status_code == 403, (method, path, ours.status_code)
        if path in lists and method != "post":
            continue
        theirs = elsewhere.call(method, path, data)
        if path in ("tax-rates/", "reminder-plans/", "invoice-exports/") or path.startswith("payment-account/"):
            continue
        if path in ("payments/match/", "payments/bulk/"):
            # A line of theirs that fits nothing
            assert scene["sent"]["id"] not in str(theirs.data) and not theirs.data.get("recorded"), path
            continue
        assert theirs.status_code in (400, 404), (method, path, theirs.status_code)
    assert everything() == before


def test_ids_in_a_body_from_another_workspace(scene, elsewhere, admin, person):
    """Their admin has a client, a budget and a draft. Everything we send along is ours."""
    from plane.db.models import ClientCompany, ClientCompanyProject, Project

    project = Project.objects.get(identifier="THR")
    client = ClientCompany.objects.create(workspace=project.workspace, name="Harbor")
    ClientCompanyProject.objects.create(company=client, project=project)
    budget = elsewhere.make_budget([HOURS], project_id=str(project.id))
    draft = elsewhere.ok("post", "invoices/", {"client_id": str(client.id), "currency": "USD"})
    typed = {"text": "Stamps", "quantity": "1", "price": "10"}
    draft = elsewhere.ok("post", f"invoices/{draft['id']}/lines/", {"version": draft["version"], **typed})
    base, version = f"invoices/{draft['id']}/", {"version": draft["version"]}
    line = f"{base}lines/{draft['lines'][0]['id']}/"
    before = everything(), everything("elsewhere")
    our_client, our_line = str(scene["client"].id), scene["sent"]["lines"][0]["id"]
    our_budget, our_service = str(scene["books"].line.budget_id), str(scene["books"].line.id)
    our_rate, member = str(scene["rate"].id), str(person(money="all").user.id)
    our_contact = str(ClientContact.objects.get(company=scene["client"]).id)
    hours = [{"key": "until", "until": "2026-12-22"}]
    theirs = {"client_id": str(client.id), "currency": "USD"}
    for method, path, data in [
        ("post", "invoices/", {**theirs, "client_id": our_client}),
        ("post", "invoices/", {**theirs, "budgets": [{"budget_id": our_budget, "choices": hours}]}),
        ("patch", f"clients/{client.id}/billing/", {"tax_rate_id": our_rate}),
        ("patch", f"clients/{client.id}/reminders/", {"plan_id": str(scene["firm"].id)}),
        ("patch", base, {**version, "owner_id": member}),
        ("post", f"{base}lines/", {**version, **typed, "tax_rate_id": our_rate}),
        ("patch", line, {**version, "tax_rate_id": our_rate}),
        ("post", f"{base}order/", {**version, "line_ids": [our_line]}),
        ("post", f"{base}group/", {**version, "budget_id": our_budget, "by": "week"}),
        ("post", f"{base}over/", {**version, "service_id": our_service}),
        ("post", f"{base}send/", {**version, "total": draft["total"], "contact_ids": [our_contact]}),
        ("get", f"invoices/choices/?client={our_client}", None),
    ]:
        answer = elsewhere.call(method, path, data)
        assert answer.status_code in (400, 404), (method, path, data, answer.status_code, answer.data)
        assert "Bakery" not in str(answer.data) and "Design" not in str(answer.data)
    assert (everything(), everything("elsewhere")) == before
    assert Budget.objects.filter(pk=budget["id"]).exists()


def test_ids_of_another_client(scene, admin, make_client, make_project, make_item):
    """In one workspace, a line of one client never ends up on the invoice of another."""
    project = make_project("LUM")
    lumen = make_client("Lumen", project)
    theirs = Books(admin, make_item(project, lumen))
    theirs.budget(HOURS).work(HOUR)
    contact = ClientContact.objects.create(company=lumen, name="Ada", email="ada@lumen.test", handles_invoices=True)
    draft = scene["draft"]
    base, version = f"invoices/{draft['id']}/", {"version": draft["version"]}
    other = make(admin, lumen, pick(theirs))
    before = everything()
    bakery = {"client_id": str(scene["client"].id), "currency": "USD"}
    for method, path, data in [
        ("post", "invoices/", {**bakery, "budgets": [pick(theirs)]}),
        ("patch", f"{base}lines/{other['lines'][0]['id']}/", {**version, "text": "Mine"}),
        ("delete", f"{base}lines/{other['lines'][0]['id']}/", version),
        ("post", f"{base}order/", {**version, "line_ids": [other["lines"][0]["id"]]}),
        ("post", f"{base}group/", {**version, "budget_id": str(theirs.line.budget_id), "by": "week"}),
        ("post", f"{base}over/", {**version, "service_id": str(theirs.line.id)}),
        ("post", f"{base}send/", {**version, "total": draft["total"], "contact_ids": [str(contact.id)]}),
        ("post", f"invoices/{scene['sent']['id']}/credit/", {"lines": [{"line_id": other["lines"][0]["id"]}]}),
        ("post", f"invoices/{scene['sent']['id']}/emails/", {"ids": [str(uuid4())]}),
    ]:
        answer = admin.call(method, path, data)
        assert answer.status_code in (400, 404), (method, path, answer.status_code, answer.data)
    assert everything() == before
    assert get(admin, draft)["version"] == draft["version"]


def test_signed_out(scene):
    from rest_framework.test import APIClient

    for method, path, data in calls(scene):
        answer = getattr(APIClient(), method)(f"/api/workspaces/northside/{path}", data, format="json")
        assert answer.status_code == 401, (method, path)


def test_with_billing_off(scene, admin, ws):
    from plane.utils.modules import turn_off

    turn_off(ws, "billing")
    before = everything()
    for method, path, data in calls(scene):
        assert admin.call(method, path, data).status_code == 404, (method, path)
    assert everything() == before
