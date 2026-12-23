# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""An open pitch never looks like agreed work. Only the people of the deal see its budget."""

from datetime import date
from unittest import mock

import pytest
from django.db import transaction
from django.utils import timezone

from plane.bgtasks.budget_task import run_retainers
from plane.db.models import (
    Budget,
    BudgetPeriod,
    ClientContact,
    Deal,
    DealMember,
    RecordActivity,
    Service,
    ServicePeriod,
    WorkItemService,
)
from plane.tests.contract.app.budget.conftest import Person
from plane.tests.contract.app.budget.test_money_access import MONTH, _pages
from plane.tests.factories import UserFactory
from plane.utils.budget_closing import ClientBudgets
from plane.utils.budget_periods import arrange_periods
from plane.utils.modules import turn_off, turn_on
from plane.utils.money import Money

pytestmark = [pytest.mark.contract, pytest.mark.django_db]

LINE = {"name": "Secret line", "quantity": "1", "price": "777.77"}
SECRETS = ("Secret pitch", "Secret line", "777.77")
ON_THE_DEAL = "This budget belongs to a deal that's still open. Change it on the deal."


@pytest.fixture
def mia(person, web):
    return person(money="own", projects=[web], name="Mia")


@pytest.fixture
def noor(person, web):
    return person(money="own", projects=[web], name="Noor")


@pytest.fixture
def pitch(propose, mia, bakery):
    return propose(mia, bakery, LINE)


@pytest.fixture
def add(pitch):
    def to_deal(person, deal=pitch):
        return DealMember.objects.create(deal=deal, user=person.user)

    return to_deal


def url(deal, *path):
    return "/".join(["budgets", str(deal.budget_id), *(str(part) for part in path), ""])


def client_person(company):
    user, now = UserFactory(first_name="Cleo"), timezone.now()
    ClientContact.objects.create(
        company=company, email=user.email, user=user, invited_at=now, joined_at=now, handles_invoices=True
    )
    return Person(user, base="/api/portal/northside")


class TestItShowsNowhere:
    def test_on_no_page_of_the_team(self, admin, web, item, pitch, person):
        turn_on(web.workspace, "reports", "ai", "automations")
        budget = {"id": str(admin.make_budget(project_id=str(web.id))["id"])}
        client = pitch.client_id
        pages = [
            *_pages(budget, item),
            *("budgets/?state=active", "budgets/?state=finished", f"budgets/?client={client}"),
            *(f"clients/{client}/items/", f"clients/{client}/files/", "dashboards/", "reports/sources/"),
            *("rate-cards/", f"dashboards/chart/?measure=worth&{MONTH}", "module-switches/"),
            f"projects/{item.project_id}/issues/{item.id}/line/?date=2026-12-10",
        ]
        everything = person(money="all", projects=[web])
        for reader in (admin, everything):
            for page in pages:
                response = reader.call("get", page)
                if response.status_code == 403 and reader is not admin:
                    continue
                assert response.status_code == 200, (page, response.data)
                text = response.content.decode()
                assert not [secret for secret in (*SECRETS, str(pitch.budget_id)) if secret in text], page

    def test_in_no_portal(self, bakery, pitch):
        # Even if the client was going to see its amounts later
        Budget.objects.filter(pk=pitch.budget_id).update(client_sees="money")
        client = client_person(bakery)
        assert client.ok("get", "budgets/")["results"] == []
        assert "budgets" not in client.ok("get", "")["sections"]
        assert client.call("get", url(pitch)).status_code == 404

    def test_nobody_asks_for_it_by_state(self, admin):
        assert admin.call("get", "budgets/?state=proposed").status_code == 400

    def test_a_client_with_only_a_deal_has_no_budgets(self, admin, bakery, pitch):
        assert ClientBudgets().count(bakery) == 0
        assert Money(admin.user, "northside").budgets().count() == 0

    def test_a_work_item_forgets_its_line_while_the_deal_is_open_again(self, admin, web, item, pitch):
        WorkItemService.objects.create(issue=item, project=web, service=pitch.budget.services.get())
        assert admin.ok("get", f"projects/{web.id}/issues/{item.id}/line/")["line"] is None


class TestNothingRunsOnIt:
    def test_no_time_lands_on_it(self, admin, item, pitch):
        assert admin.logged(item)["service_id"] is None
        response = admin.log(item, service_id=str(pitch.budget.services.get().id))
        assert (response.status_code, response.data["field"]) == (400, "service_id")

    def test_no_time_is_placed_on_it(self, admin, item, pitch):
        entry = admin.logged(item)
        data = {"service_id": str(pitch.budget.services.get().id), "entry_ids": [entry["id"]]}
        assert admin.refused("post", url(pitch, "unplaced"), data)[0] == ON_THE_DEAL

    def test_a_retainer_opens_no_months(self, admin, mia, bakery, propose):
        deal = propose(mia, bakery, {**LINE, "quantity": "30"}, kind="retainer")
        # As if someone had given it a first day already
        Budget.objects.filter(pk=deal.budget_id).update(starts_on=date(2026, 1, 1))
        run_retainers()
        with transaction.atomic():
            arrange_periods(Budget.objects.get(pk=deal.budget_id))
        assert admin.refused("post", url(deal, "periods"))[0] == ON_THE_DEAL
        assert (BudgetPeriod.objects.count(), ServicePeriod.objects.count()) == (0, 0)


class TestWhoOpensIt:
    def test_the_owner_of_the_deal_changes_its_lines(self, mia, pitch):
        seen = mia.ok("get", url(pitch))
        assert (seen["state"], seen["can_edit"], seen["total"]) == ("proposed", True, "777.77")
        line = seen["lines"][0]
        seen = mia.ok("post", url(pitch, "lines"), {"lines": [{"name": "More", "quantity": "2", "price": "10"}]})
        assert seen["total"] == "797.77"
        path = url(pitch, "lines", line["id"])
        assert mia.ok("patch", path, {"version": 1, "price": "100"})["total"] == "120.00"
        section = mia.ok("post", url(pitch, "sections"), {"name": "Later"})["sections"][0]
        mia.ok("patch", url(pitch, "sections", section["id"]), {"name": "Now"})
        order = {"sections": [section["id"]], "lines": [{"id": line["id"], "section_id": section["id"]}]}
        mia.ok("post", url(pitch, "order"), order)
        mia.ok("delete", url(pitch, "sections", section["id"]))
        assert mia.ok("delete", path)["total"] == "20.00"
        assert mia.ok("get", url(pitch, "suggestions"))

    def test_people_who_were_added_read_the_prices(self, noor, pitch, add):
        add(noor)
        seen = noor.ok("get", url(pitch))
        assert (seen["can_edit"], seen["lines"][0]["price"]) == (False, "777.77")
        line = pitch.budget.services.get()
        for method, path, data in [
            ("patch", url(pitch, "lines", line.id), {"version": 1, "price": "1"}),
            ("post", url(pitch, "lines"), {"lines": [LINE]}),
            ("patch", url(pitch), {"name": "Mine"}),
        ]:
            assert noor.call(method, path, data).status_code == 403

    def test_others_get_nothing(self, person, web, noor, pitch, add):
        everything, nothing = person(money="all", projects=[web]), person(projects=[web])
        for reader in (everything, noor, nothing):
            assert reader.call("get", url(pitch)).status_code == 404
        # Being added isn't enough without access to money
        add(nothing)
        assert nothing.call("get", url(pitch)).status_code == 404

    def test_someone_who_lost_their_access_to_money(self, mia, pitch):
        mia.user.member_workspace.update(money_access="none")
        assert mia.call("get", url(pitch)).status_code == 404

    def test_with_sales_off_nobody_does(self, ws, admin, mia, pitch):
        turn_off(ws, "sales")
        for reader in (admin, mia):
            assert reader.call("get", url(pitch)).status_code == 404
        assert admin.ok("get", "budgets/")["budgets"] == []


class TestTheBudgetItself:
    def test_is_changed_on_the_deal(self, admin, pitch):
        for method, data in (("patch", {"name": "Mine"}), ("patch", {"state": "active"}), ("delete", None)):
            assert admin.refused(method, url(pitch), data)[0] == ON_THE_DEAL
        pitch.budget.refresh_from_db()
        assert (pitch.budget.name, pitch.budget.state) == ("Secret pitch", "proposed")

    def test_nobody_proposes_one_by_hand(self, admin, web, bakery):
        budget = admin.make_budget(project_id=str(web.id))
        assert admin.call("patch", f"budgets/{budget['id']}/", {"state": "proposed"}).status_code == 400
        new = {"name": "Mine", "client_id": str(bakery.id), "state": "proposed"}
        assert admin.call("post", "budgets/", new).status_code == 400

    def test_its_deal_shows_to_who_can_open_it(self, admin, mia, person, web, pitch):
        reference = {"id": str(pitch.id), "name": "Secret pitch"}
        assert mia.ok("get", url(pitch))["deal"] == reference
        Budget.objects.filter(pk=pitch.budget_id).update(state="active")
        for reader, sees in ((admin, reference), (mia, reference), (person(money="all"), None)):
            [row] = reader.ok("get", "budgets/")["budgets"]
            assert (row["deal"], reader.ok("get", url(pitch))["deal"]) == (sees, sees)

    def test_a_lost_deal_keeps_its_services(self, mia, admin, pitch):
        lost = pitch.workspace.deal_stages.create(kind="lost", key="lost")
        Deal.objects.filter(pk=pitch.pk).update(stage=lost)
        for reader in (mia, admin):
            assert reader.refused("post", url(pitch, "lines"), {"lines": [LINE]})[0] == (
                "This deal is lost. Reopen it first."
            )
        assert mia.ok("get", url(pitch))["can_edit"] is True


class TestItsHistory:
    def test_no_event_leaves(self, mia, pitch, django_capture_on_commit_callbacks):
        with mock.patch("plane.utils.activity.publish_event.delay") as published:
            with django_capture_on_commit_callbacks(execute=True):
                mia.ok("post", url(pitch, "lines"), {"lines": [LINE]})
                mia.ok("patch", url(pitch, "lines", pitch.budget.services.first().id), {"version": 1, "price": "5"})
        assert not [call for call in published.call_args_list if call.args[0]["record_type"] == "budget"]
        assert RecordActivity.objects.filter(record_type="budget", record_id=pitch.budget_id).count() == 2

    def test_an_active_budget_still_tells(self, admin, web, bakery, django_capture_on_commit_callbacks):
        with mock.patch("plane.utils.activity.publish_event.delay") as published:
            with django_capture_on_commit_callbacks(execute=True):
                admin.make_budget(project_id=str(web.id))
        assert [call.args[0]["verb"] for call in published.call_args_list] == ["created"]

    def test_is_for_the_people_of_the_deal(self, mia, noor, person, web, pitch, add):
        mia.ok("patch", url(pitch, "lines", Service.objects.get().id), {"version": 1, "price": "5"})
        path = f"activity/budget/{pitch.budget_id}/"
        assert noor.call("get", path).status_code == 404
        assert person(money="all", projects=[web]).call("get", path).status_code == 404
        add(noor)
        for reader in (mia, noor):
            [row] = reader.ok("get", path)["results"]
            assert (row["field"], row["new"]["value"]) == ("line_price", "5.00")
