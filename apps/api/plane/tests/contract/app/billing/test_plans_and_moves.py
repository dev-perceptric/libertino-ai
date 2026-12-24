# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Payment plans and planned invoices, once a line goes to another budget or nothing more is invoiced."""

from datetime import date

import pytest

from plane.bgtasks.planned_invoices_task import make_planned_invoices
from plane.db.models import Budget, ClientCompanyProject, Invoice
from plane.tests.contract.app.billing.test_payment_plans import at, milestone, reached, site  # noqa: F401 -- fixtures

pytestmark = [pytest.mark.contract, pytest.mark.django_db]

TODAY = date(2026, 12, 22)


@pytest.fixture
def move(admin, site, bakery):  # noqa: F811
    def to(project):
        fields = {"project_id": str(project.id)} if project else {"client_id": str(bakery.id)}
        other = admin.make_budget([{"name": "Text", "quantity": "5", "price": "80"}], name="Phase two", **fields)
        admin.ok("post", f"budgets/{site.id}/lines/{site.line_id}/move/", {"budget_id": other["id"]})
        site.id = other["id"]
        site.path = f"budgets/{site.id}/lines/{site.line_id}/payment-plan/"
        return site

    return to


class TestAMovedLine:
    def test_its_plan_goes_along(self, site, milestone, move, web, commit):  # noqa: F811
        design = milestone()
        site.save(at("milestone", milestone_id=str(design.id)), at("date", on="2027-01-15"))
        before = site.plan()
        move(web)
        assert site.plan() == before
        commit(reached, design)
        assert site.states() == ["drafted", "waiting"]

    @pytest.mark.parametrize("has_project", [True, False])
    def test_a_milestone_of_the_old_project(self, site, milestone, move, make_project, bakery, commit, has_project):  # noqa: F811
        """The other budget knows nothing about it, so someone bills this part with a click."""
        design = milestone()
        site.save(at("milestone", milestone_id=str(design.id)), at("date", on="2027-01-15"))
        other = make_project("TWO") if has_project else None
        if other:
            ClientCompanyProject.objects.create(workspace=other.workspace, company=bakery, project=other)
        move(other)
        first, second = site.plan()["parts"]
        assert (first["when"], first["milestone"], first["amount"]) == ("click", None, "3000.00")
        assert (second["when"], second["on"]) == ("date", "2027-01-15")
        commit(reached, design)
        assert not Invoice.objects.exists()


class TestNothingMoreToInvoice:
    def test_no_draft_and_no_message(self, site, milestone, messages, commit):  # noqa: F811
        gone, done = milestone("Text"), milestone("Launch")
        site.save(
            at("milestone", milestone_id=str(gone.id), share="25"),
            at("milestone", milestone_id=str(done.id), share="25"),
            at("date", on="2026-12-22"),
        )
        gone.delete()
        Budget.objects.filter(pk=site.id).update(state="finished", finished_on=TODAY, nothing_more_on=TODAY)
        commit(reached, done)
        commit(make_planned_invoices)
        assert (Invoice.objects.count(), messages) == (0, [])
        assert site.click().status_code == 400
        assert site.choices() == []
