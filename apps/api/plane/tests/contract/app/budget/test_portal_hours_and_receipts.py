# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Receipts and planned hours in the portal. They need several things at once, so each is taken away in turn."""

import json
from datetime import date
from unittest.mock import patch

import pytest
from django.db import models

from plane.bgtasks.budget_task import run_retainers
from plane.db.models import Budget, ClientContact, ClientWorkItem, Expense, FileAsset, Service
from plane.tests.contract.app.budget.conftest import HOUR, Person
from plane.tests.contract.app.budget.test_portal_budget import contact  # noqa: F401
from plane.utils.ai.sources import client_view
from plane.utils.client_portal import visible_client_items
from plane.utils.modules import turn_off

pytestmark = [pytest.mark.contract, pytest.mark.django_db]

LINK = "https://files.example/link"
LINES = [{"name": "Design", "quantity": "40", "price": "100"}, {"name": "Photos", "billing": "cost", "price": "800"}]


@pytest.fixture(autouse=True)
def storage():
    with patch("plane.app.views.budget.receipt.S3Storage") as storage:
        storage.return_value.generate_presigned_url.return_value = LINK
        yield storage


@pytest.fixture
def add_receipt():
    def add(expense, name="receipt.pdf"):
        expense.receipt = FileAsset.objects.create(
            attributes={"name": name, "type": "application/pdf", "size": 10},
            **{"asset": f"{expense.workspace_id}/{expense.id}-{name}", "size": 10, "is_uploaded": True},
            **{"workspace": expense.workspace, "entity_type": "PRIVATE_EXPENSE_RECEIPT"},
        )
        expense.save()
        return expense

    return add


@pytest.fixture
def budget(admin, web, bakery):
    return admin.make_budget(LINES, project_id=str(web.id), client_sees="money")


@pytest.fixture
def receipt(budget, spent, add_receipt):
    """One the client gets to see."""
    return add_receipt(spent(budget, "411.37", budget["lines"][1]["id"], billed=500, show_client=True))


@pytest.fixture
def cleo(bakery, contact):  # noqa: F811
    return contact(bakery, handles_invoices=True)


def _file(expense, budget):
    return f"budgets/{budget['id']}/receipts/{expense.id}/"


def _listed(client, budget, query=""):
    return client.ok("get", f"budgets/{budget['id']}/{query}").get("receipts")


def _is_gone(client, budget, expense):
    return not _listed(client, budget) and client.refused_code("get", _file(expense, budget)) == 404


class TestReceipts:
    def test_the_list_and_the_file(self, cleo, budget, receipt):
        assert _listed(cleo, budget) == [{"id": str(receipt.id), "date": date(2026, 12, 10), "text": "Photos"}]
        answer = cleo.call("get", _file(receipt, budget))
        assert (answer.status_code, answer.url) == (302, LINK)

    @pytest.mark.parametrize(
        "fields", [{"show_client": False}, {"payer": "us", "billable_amount": 0}, {"receipt": None}]
    )
    def test_everything_has_to_be_there(self, cleo, budget, receipt, fields):
        Expense.objects.filter(pk=receipt.pk).update(**fields)
        assert _is_gone(cleo, budget, receipt)

    @pytest.mark.parametrize("client_sees", ["hours", "nothing"])
    def test_a_client_who_sees_no_money(self, admin, cleo, budget, receipt, client_sees):
        admin.ok("patch", f"budgets/{budget['id']}/", {"client_sees": client_sees})
        assert cleo.refused_code("get", _file(receipt, budget)) == 404
        if client_sees == "hours":
            assert "receipts" not in cleo.ok("get", f"budgets/{budget['id']}/")

    def test_a_contact_who_handles_no_invoices(self, bakery, contact, budget, receipt):  # noqa: F811
        sam = contact(bakery, name="Sam")
        assert "receipts" not in sam.ok("get", f"budgets/{budget['id']}/")
        assert sam.refused_code("get", _file(receipt, budget)) == 404

    def test_it_goes_when_the_expense_does(self, cleo, budget, receipt):
        receipt.delete()
        assert _is_gone(cleo, budget, receipt)

    def test_unticking_closes_the_file(self, admin, cleo, budget, receipt):
        assert _listed(cleo, budget)
        admin.ok("patch", f"expenses/{receipt.id}/", {"show_client": False})
        assert _is_gone(cleo, budget, receipt)

    def test_without_budgets(self, ws, cleo, budget, receipt):
        turn_off(ws, "budgets")
        assert cleo.refused_code("get", _file(receipt, budget)) in (403, 404)

    def test_two_clients(self, admin, web, make_client, contact, budget, receipt):  # noqa: F811
        lumen = make_client("Lumen", web)
        theirs = admin.make_budget(
            LINES, client_id=str(lumen.id), project_id=str(web.id), client_sees="money", name="Launch"
        )
        lena = contact(lumen, handles_invoices=True, name="Lena")
        assert lena.refused_code("get", _file(receipt, budget)) == 404
        # Nor through a budget of their own
        assert lena.refused_code("get", _file(receipt, theirs)) == 404
        assert _listed(lena, theirs) == []

    def test_another_workspace(self, southside, budget, receipt):
        stranger = Person(southside.user, base="/api/portal/northside")
        assert stranger.refused_code("get", _file(receipt, budget)) in (403, 404)

    def test_a_retainer_shows_the_month(self, admin, web, cleo, clock, spent, add_receipt):
        clock("2026-11-20")
        plan = admin.make_retainer(project_id=str(web.id), client_sees="money")
        clock("2026-12-20")
        run_retainers()
        old, new = (
            add_receipt(spent(plan, "50", billed=50, date=day, text=text, show_client=True))
            for day, text in (("2026-11-21", "Before"), ("2026-12-03", "Now"))
        )
        page = cleo.ok("get", f"budgets/{plan['id']}/")
        assert [row["text"] for row in page["receipts"]] == ["Now"]
        before = _listed(cleo, plan, f"?period={page['period']['previous_id']}")
        assert [row["text"] for row in before] == ["Before"]
        for expense in (old, new):
            assert cleo.call("get", _file(expense, plan)).status_code == 302

    def test_another_client_starts_with_nothing(self, admin, make_client, make_project, contact, spent, add_receipt):  # noqa: F811
        """The budget goes from Bakery to Lumen. Whoever ticked the receipt meant Bakery."""
        ops = make_project("OPS")
        first, lumen = make_client("Harbor"), make_client("Lumen", ops)
        budget = admin.make_budget(LINES, client_id=str(first.id), client_sees="money")
        admin.ok("patch", f"budgets/{budget['id']}/", {"client_sees_planned_hours": True})
        receipt = add_receipt(spent(budget, "50", billed=50, show_client=True))
        data = {"client_id": str(lumen.id), "is_confirmed": True}
        admin.ok("patch", f"budgets/{budget['id']}/", data)
        lena = contact(lumen, handles_invoices=True, name="Lena")
        assert lena.refused_code("get", _file(receipt, budget)) == 404
        # Someone shares it with Lumen, and still nothing of before shows
        changed = admin.ok("patch", f"budgets/{budget['id']}/", {"client_sees": "money"})
        assert changed["client_sees_planned_hours"] is False
        assert _is_gone(lena, budget, receipt)

    def test_an_expense_that_goes_to_another_client(self, admin, make_client, contact, receipt):  # noqa: F811
        lumen = make_client("Lumen")
        theirs = admin.make_budget(LINES, client_id=str(lumen.id), client_sees="money")
        line_id = theirs["lines"][1]["id"]
        admin.ok("patch", f"expenses/{receipt.id}/", {"budget_id": theirs["id"], "service_id": line_id})
        assert _is_gone(contact(lumen, handles_invoices=True), theirs, receipt)

    def test_a_full_expense_leaks_nothing(self, cleo, budget, receipt):
        secrets, changed = [], {}
        for number, field in enumerate(Expense._meta.concrete_fields, start=7101):
            if field.primary_key or field.is_relation or field.choices or field.name in ("number", "text", "currency"):
                continue
            if isinstance(field, (models.CharField, models.TextField)):
                changed[field.name] = f"secret-{field.name}"[: field.max_length]
            elif isinstance(field, models.DecimalField) and field.name != "billable_amount":
                changed[field.name] = number % 100 if field.max_digits <= 5 else number
        # Part of the amount
        changed["tax"] = 1013
        assert {"vendor", "amount", "net_amount", "markup"} <= set(changed)
        secrets = [str(value) for name, value in changed.items() if name != "markup"]
        Expense.objects.filter(pk=receipt.pk).update(**changed)
        page = cleo.ok("get", f"budgets/{budget['id']}/")
        assert [set(row) for row in page["receipts"]] == [{"id", "date", "text"}]
        text = json.dumps(page, default=str)
        assert not [secret for secret in [*secrets, receipt.number] if secret in text]


class TestPlannedHours:
    @pytest.fixture
    def shared(self, admin, budget, web, bakery, item, make_item):
        """Homepage with a sub-item, on the design line: 6 and 2 hours."""
        ClientWorkItem.objects.update_or_create(
            issue=item, defaults={"project": web, "company": bakery, "is_shared": True}
        )
        admin.ok("patch", f"budgets/{budget['id']}/", {"client_sees_planned_hours": True})
        header = make_item(web, parent=item, name="Header")
        for issue, hours in ((item, 6), (header, 2)):
            path = f"projects/{web.id}/issues/{issue.id}/hours/"
            admin.ok("put", path, {"planned_minutes": hours * HOUR})
        admin.ok("put", f"projects/{web.id}/issues/{item.id}/line/", {"service_id": budget["lines"][0]["id"]})
        return ClientWorkItem.objects.get(issue=item)

    def _planned(self, client, shared):
        return client.ok("get", f"items/{shared.id}/").get("planned_minutes")

    def test_with_everything_on(self, cleo, contact, bakery, shared):  # noqa: F811
        assert self._planned(cleo, shared) == 8 * HOUR
        # Hours aren't money
        assert self._planned(contact(bakery, name="Sam"), shared) == 8 * HOUR

    def test_who_reads_the_setting(self, admin, person, web, budget, shared):
        assert admin.budget(budget)["client_sees_planned_hours"] is True
        assert "client_sees_planned_hours" not in person(projects=[web]).budget(budget)

    @pytest.mark.parametrize("fields", [{"client_sees_planned_hours": False}, {"client_sees": "nothing"}])
    def test_the_budget_has_to_say_so(self, admin, cleo, budget, shared, fields):
        admin.ok("patch", f"budgets/{budget['id']}/", fields)
        assert self._planned(cleo, shared) is None

    def test_sharing_again_starts_without(self, admin, cleo, budget, shared):
        for client_sees in ("nothing", "hours"):
            changed = admin.ok("patch", f"budgets/{budget['id']}/", {"client_sees": client_sees})
        assert changed["client_sees_planned_hours"] is False
        assert self._planned(cleo, shared) is None

    def test_a_line_that_isnt_by_the_hour(self, admin, web, cleo, budget, shared):
        Service.objects.filter(pk=budget["lines"][0]["id"]).update(billing="fixed")
        assert self._planned(cleo, shared) is None

    def test_without_budgets(self, ws, cleo, shared):
        turn_off(ws, "budgets")
        assert self._planned(cleo, shared) is None

    def test_nothing_planned(self, admin, web, cleo, shared):
        for issue in (shared.issue, shared.issue.parent_issue.get()):
            admin.ok("put", f"projects/{web.id}/issues/{issue.id}/hours/", {"planned_minutes": 0})
        assert self._planned(cleo, shared) is None

    def test_two_clients(self, web, make_client, contact, cleo, shared):  # noqa: F811
        """Work for Lumen on a line of Bakery, from before it changed hands: Bakery's setting says nothing for Lumen."""
        lumen = make_client("Lumen", web)
        lena = contact(lumen, handles_invoices=True, name="Lena")
        assert lena.call("get", f"items/{shared.id}/").status_code == 404
        ClientWorkItem.objects.filter(pk=shared.pk).update(company=lumen)
        assert self._planned(lena, shared) is None
        # Also for someone who is with both
        user = cleo.handler._force_user
        now = Budget.objects.first().created_at
        ClientContact.objects.create(company=lumen, email=user.email, user=user, invited_at=now, joined_at=now)
        assert self._planned(cleo, shared) is None

    def test_a_sub_item_of_another_client(self, admin, web, make_client, make_item, cleo, shared):
        """Lumen's hours, and those of everything below, are nothing for Bakery. The team still counts them."""
        lumen = make_client("Lumen", web)
        theirs = make_item(web, client=lumen, parent=shared.issue, name="For Lumen")
        below = make_item(web, parent=theirs, name="Below it")
        for issue in (theirs, below):
            admin.ok("put", f"projects/{web.id}/issues/{issue.id}/hours/", {"planned_minutes": 40 * HOUR})
        assert self._planned(cleo, shared) == 8 * HOUR
        team = admin.ok("get", f"projects/{web.id}/issues/{shared.issue_id}/hours/")
        assert team["planned_total"] == 88 * HOUR

    def test_the_ai_text_has_no_planned_hours(self, admin, web, ws, shared):
        # With what the portal reads along
        [shared] = visible_client_items([shared.company_id])
        before = client_view(shared, ws.slug)
        admin.ok("put", f"projects/{web.id}/issues/{shared.issue_id}/hours/", {"planned_minutes": 77})
        assert client_view(shared, ws.slug) == before
        assert "planned" not in json.dumps(before, default=str)
