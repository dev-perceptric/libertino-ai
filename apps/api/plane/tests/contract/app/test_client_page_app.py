# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

# Fixtures come in by import and are used by name
# ruff: noqa: F401, F811

"""What the page of a client says on top, its details, and leads."""

import pytest
from django.utils import timezone

from plane.db.models import (
    ClientCompany,
    ClientContact,
    ClientWorkItem,
    Intake,
    IntakeIssue,
    RecordActivity,
    ReviewRound,
)
from plane.tests.contract.app.budget.conftest import Person as Reader
from plane.tests.contract.app.deal.conftest import (
    admin,
    bakery,
    budget_ws,
    clock,
    item,
    make_client,
    make_deal,
    make_item,
    make_project,
    mia,
    no_money,
    noor,
    person,
    web,
    ws,
)
from plane.tests.team import other_ws
from plane.utils.modules import turn_off, turn_on

pytestmark = [pytest.mark.contract, pytest.mark.django_db]


@pytest.fixture
def everything(person):
    return person(money="all", name="Eve")


@pytest.fixture
def june(clock):
    clock("2026-06-20T12:00:00Z")


def summary(reader, client):
    return reader.ok("get", f"clients/{client.id}/summary/")


def row(reader, client):
    return next(row for row in reader.ok("get", "clients/") if row["id"] == str(client.id))


class TestLeftThisMonth:
    def test_one_retainer_doesnt_make_up_for_another(self, june, admin, bakery, web, make_project, make_item):
        more = make_project("MORE")
        bakery.company_projects.create(project=more)
        for project, quantity, hours in ((web, "50", 30), (more, "10", 12)):
            admin.make_retainer(
                [{"name": "Care", "quantity": quantity, "price": "100"}],
                project_id=str(project.id),
                client_id=str(bakery.id),
            )
            work = make_item(project, bakery)
            for day in (9, 10):
                admin.logged(work, minutes=hours * 30, date=f"2026-06-{day:02}")
        assert summary(admin, bakery)["left_this_month"] == {"left_minutes": 1200, "over_minutes": 120}

    def test_only_retainers_i_can_open(self, june, admin, mia, bakery, web, make_project):
        hidden = make_project("HID")
        bakery.company_projects.create(project=hidden)
        for project in (web, hidden):
            admin.make_retainer(project_id=str(project.id), client_id=str(bakery.id))
        assert summary(mia, bakery)["left_this_month"]["left_minutes"] == 40 * 60
        assert summary(admin, bakery)["left_this_month"]["left_minutes"] == 80 * 60

    def test_hours_a_month_without_a_retainer(self, june, admin, no_money, bakery, item):
        ClientCompany.objects.filter(pk=bakery.pk).update(monthly_hours=30)
        admin.logged(item, minutes=600, date="2026-06-10")
        admin.logged(item, minutes=300, date="2026-05-31")
        for reader in (admin, no_money):
            assert summary(reader, bakery)["left_this_month"] == {"left_minutes": 1200, "over_minutes": 0}

    def test_hours_a_month_only_for_who_sees_all_the_work(
        self, june, no_money, everything, admin, bakery, make_project
    ):
        ClientCompany.objects.filter(pk=bakery.pk).update(monthly_hours=30)
        bakery.company_projects.create(project=make_project("HID"))
        for reader in (no_money, everything):
            assert "left_this_month" not in summary(reader, bakery)
        assert summary(admin, bakery)["left_this_month"]["left_minutes"] == 30 * 60

    def test_nothing_agreed(self, june, admin, bakery):
        assert summary(admin, bakery) == {"open_requests": 0, "waiting_reviews": 0}

    def test_finished_and_later_retainers_dont_count(self, june, admin, bakery, web):
        admin.make_retainer(project_id=str(web.id), client_id=str(bakery.id), starts_on="2026-07-01")
        assert "left_this_month" not in summary(admin, bakery)

    def test_budgets_off(self, june, ws, admin, bakery):
        ClientCompany.objects.filter(pk=bakery.pk).update(monthly_hours=30)
        turn_off(ws, "budgets")
        assert "left_this_month" not in summary(admin, bakery)


class TestWaiting:
    @pytest.fixture
    def two_projects(self, ws, web, bakery, make_project, make_item):
        """A waiting request and a version without an answer in each of two projects."""
        hidden = make_project("HID")
        bakery.company_projects.create(project=hidden)
        for project in (web, hidden):
            asked = make_item(project)
            ClientWorkItem.objects.create(issue=asked, project=project, company=bakery, is_shared=True, is_request=True)
            intake = Intake.objects.create(name="Intake", project=project, workspace=ws)
            IntakeIssue.objects.create(intake=intake, project=project, workspace=ws, issue=asked, status=-2)
            sent = ClientWorkItem.objects.create(
                issue=make_item(project), project=project, company=bakery, is_shared=True
            )
            ReviewRound.objects.create(client_item=sent, project=project, workspace=ws)

    def test_only_from_my_projects(self, admin, no_money, bakery, two_projects):
        assert summary(admin, bakery) == {"open_requests": 2, "waiting_reviews": 2}
        assert summary(no_money, bakery) == {"open_requests": 1, "waiting_reviews": 1}

    def test_not_from_another_client(self, admin, web, make_client, two_projects):
        assert summary(admin, make_client("Mill", web)) == {"open_requests": 0, "waiting_reviews": 0}


class TestWho:
    def test_clients_i_dont_see(self, mia, person, other_ws, make_client, bakery):
        mill = make_client("Mill")
        assert mia.call("get", f"clients/{mill.id}/summary/").status_code == 404
        assert person(role=5).call("get", f"clients/{bakery.id}/summary/").status_code == 403
        turn_on(other_ws, "clients")
        olga = Reader(other_ws.owner, base="/api/workspaces/southside")
        assert olga.call("get", f"clients/{bakery.id}/summary/").status_code == 404
        assert olga.call("patch", f"clients/{bakery.id}/", {"stage": "past"}).status_code == 404

    def test_module_off(self, ws, admin, bakery):
        turn_off(ws, "clients")
        assert admin.call("get", f"clients/{bakery.id}/summary/").status_code == 404
        assert admin.call("post", "clients/leads/", {"name": "Acme"}).status_code == 404


DETAILS = {"stage": "past", "website": "bakery.example.com", "phone": "555 0100", "note": "Pays late"}


class TestDetails:
    def test_who_changes_them(self, admin, everything, mia, no_money, person, bakery):
        for reader in (admin, everything):
            changed = reader.ok("patch", f"clients/{bakery.id}/", {**DETAILS, "owner_id": str(mia.user.id)})
            assert {key: changed[key] for key in DETAILS} == {**DETAILS, "website": "https://bakery.example.com"}
            assert changed["owner"]["id"] == str(mia.user.id)
        for reader in (mia, no_money, person(role=5)):
            assert reader.call("patch", f"clients/{bakery.id}/", {"stage": "lead"}).status_code == 403

    def test_the_rest_takes_an_admin(self, everything, admin, bakery, web):
        for more in ({"project_ids": []}, {"name": "Mill"}, {"hourly_rate": "5"}, {"is_confirmed": True}):
            assert everything.call("patch", f"clients/{bakery.id}/", {"stage": "past", **more}).status_code == 403
        bakery.refresh_from_db()
        assert (bakery.stage, bakery.name) == ("client", "Bakery")

    def test_the_link_of_an_invitation_is_for_admins(self, admin, everything, ws, bakery):
        ClientContact.objects.create(workspace=ws, company=bakery, email="ben@example.com", invited_at=timezone.now())
        assert "token" in admin.ok("patch", f"clients/{bakery.id}/", {"stage": "past"})["contacts"][0]
        assert "token" not in everything.ok("patch", f"clients/{bakery.id}/", {"stage": "client"})["contacts"][0]

    def test_projects_stay(self, admin, bakery, web):
        changed = admin.ok("patch", f"clients/{bakery.id}/", {"stage": "past"})
        assert changed["project_ids"] == [str(web.id)]

    def test_what_a_member_sees(self, admin, mia, no_money, bakery):
        admin.ok("patch", f"clients/{bakery.id}/", {**DETAILS, "owner_id": str(mia.user.id)})
        assert row(mia, bakery)["note"] == "Pays late"
        seen = row(no_money, bakery)
        assert "note" not in seen and "hourly_rate" not in seen
        assert (seen["stage"], seen["phone"], seen["owner"]["id"]) == ("past", "555 0100", str(mia.user.id))

    def test_refusals(self, admin, person, other_ws, bakery):
        refused = lambda **data: admin.refused("patch", f"clients/{bakery.id}/", data)  # noqa: E731
        for owner in (other_ws.owner, person(role=5).user):
            assert refused(owner_id=str(owner.id)) == ("Pick someone from the team.", "owner_id")
        for website in ("javascript:alert(1)", "not a site", "ftp://example.com"):
            assert refused(website=website) == ("Enter a web address, such as example.com.", "website")
        assert refused(stage="friend")[1] == "stage"
        assert admin.ok("patch", f"clients/{bakery.id}/", {"website": "", "owner_id": None})["owner"] is None

    def test_the_history(self, admin, no_money, bakery):
        admin.ok("patch", f"clients/{bakery.id}/", DETAILS)
        rows = RecordActivity.objects.filter(record_id=bakery.id, verb="updated")
        assert {row.field: (row.old_value, row.new_value) for row in rows} == {
            "stage": ("client", "past"),
            "website": ("", "https://bakery.example.com"),
            "phone": ("", "555 0100"),
            "note": (None, None),
        }
        shown = no_money.ok("get", f"activity/client/{bakery.id}/")["results"]
        assert {row["field"] for row in shown} == {"stage", "website", "phone"}
        admin.ok("patch", f"clients/{bakery.id}/", DETAILS)
        assert rows.count() == 4


class TestLeads:
    def test_a_lead(self, admin, everything):
        lead = everything.ok("post", "clients/leads/", {"name": " Acme  Inc "})
        assert (lead["name"], lead["stage"], lead["project_ids"], lead["contacts"]) == ("Acme Inc", "lead", [], [])
        assert admin.refused("post", "clients/leads/", {"name": "acme inc"}) == (
            "You already have a client with this name. Pick them from the list.",
            "name",
        )
        assert admin.refused("post", "clients/leads/", {"name": "  "})[1] == "name"

    def test_who(self, mia, no_money, person):
        for reader in (mia, no_money, person(role=5)):
            assert reader.call("post", "clients/leads/", {"name": "Acme"}).status_code == 403
        assert not ClientCompany.objects.filter(name="Acme").exists()


class TestDealsKeepAClient:
    def test_the_texts(self, admin, make_client, make_deal):
        mill = make_client("Mill")
        deal = make_deal(admin, mill)
        response = admin.call("delete", f"clients/{mill.id}/")
        assert (response.status_code, response.data) == (
            400,
            {
                "error": "This client has deals, so they can't be deleted. "
                "Archive them instead: the deals stay, and their people lose access.",
                "blocked_by": ["deals"],
            },
        )
        admin.ok("post", f"clients/{mill.id}/archive/")
        assert admin.refused("delete", f"clients/{mill.id}/")[0] == (
            "This client has deals, so they can't be deleted. They stay with your archived clients."
        )
        admin.call("delete", f"deals/{deal['id']}/")
        assert admin.call("delete", f"clients/{mill.id}/").status_code == 204

    def test_an_archived_client_takes_nothing_new(self, admin, bakery):
        admin.ok("post", f"clients/{bakery.id}/archive/")
        data = {"name": "New", "client_id": str(bakery.id)}
        for path in ("deals/", "budgets/"):
            assert admin.refused("post", path, data)[1] == "client_id"
