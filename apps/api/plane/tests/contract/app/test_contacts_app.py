# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

# Fixtures come in by import and are used by name
# ruff: noqa: F401, F811

"""People the agency knows: who on the team sees them, and that knowing someone opens nothing for them."""

from unittest import mock
from uuid import uuid4

import pytest
from rest_framework.test import APIClient

from plane.bgtasks.client_portal_task import client_invitation_email
from plane.db.models import (
    Budget,
    ClientCompanyProject,
    ClientContact,
    ClientWorkItem,
    Deal,
    ProjectMember,
    RecordActivity,
    WorkspaceMember,
)
from plane.tests.contract.app.budget.conftest import Person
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
    person,
    web,
    ws,
)
from plane.tests.factories import ProjectMemberFactory, UserFactory
from plane.tests.team import other_ws
from plane.utils.automations.content import Look, find_things
from plane.utils.automations.parts.clients import ClientAbout, ContactAbout
from plane.utils.client_portal import claim_client_contacts
from plane.utils.clients import clients_for, contacts_for, readers_of
from plane.utils.modules import turn_on

pytestmark = [pytest.mark.contract, pytest.mark.django_db]


@pytest.fixture
def mill(make_client):
    """A client nobody but the admin works for."""
    return make_client("Mill", hourly_rate=200, note="Pays late")


@pytest.fixture
def everything(person):
    return person(money="all", name="Eva")


@pytest.fixture
def add(ws):
    def add(company, email="cleo@example.com", name="Cleo Park", **fields):
        return ClientContact.objects.create(workspace=ws, company=company, email=email, name=name, **fields)

    return add


@pytest.fixture
def invitations(monkeypatch):
    sent = mock.Mock()
    monkeypatch.setattr(client_invitation_email, "delay", sent)
    return sent


def emails(reader, query=""):
    return [row["email"] for row in reader.ok("get", f"contacts/{query}")["results"]]


class TestKnowingSomeoneOpensNothing:
    @pytest.mark.parametrize("is_at_a_client", [True, False])
    def test_the_portal_stays_closed(self, ws, bakery, add, is_at_a_client, invitations):
        contact = add(bakery if is_at_a_client else None)
        user = UserFactory(email=contact.email)
        claim_client_contacts(user)
        contact.refresh_from_db()
        assert contact.user is None
        client = APIClient()
        client.force_authenticate(user=user)
        assert client.get("/api/portal/").data == []
        assert client.get("/api/portal/northside/").status_code == 404
        assert client.get(f"/api/portal/northside/join/?token={contact.token}").status_code == 404
        assert client.post("/api/portal/northside/join/", {"token": contact.token}, format="json").status_code == 404
        assert not invitations.called

    def test_inviting_opens_it(self, admin, bakery, add, invitations):
        contact = add(bakery)
        answer = admin.ok("post", f"contacts/{contact.id}/invite/")
        assert (answer["portal"], answer["can_invite"]) == ("invited", True)
        invitations.assert_called_once_with(str(contact.id), str(admin.user.id))
        user = UserFactory(email=contact.email)
        claim_client_contacts(user)
        client = APIClient()
        client.force_authenticate(user=user)
        assert [portal["workspace_slug"] for portal in client.get("/api/portal/").data] == ["northside"]
        joined = admin.ok("get", f"contacts/{contact.id}/")
        assert (joined["portal"], joined["can_invite"]) == ("joined", False)
        assert admin.refused("post", f"contacts/{contact.id}/invite/")[0] == "This person already joined."

    def test_who_cant_be_invited(self, admin, mia, everything, bakery, make_client, add, invitations):
        alone, archived = add(None), add(make_client("Old", archived_at="2026-12-01T00:00Z"))
        colleague = add(bakery, email=mia.user.email)
        assert admin.refused("post", f"contacts/{alone.id}/invite/")[0] == (
            "Add a company first. The portal shows what belongs to it."
        )
        assert admin.refused("post", f"contacts/{archived.id}/invite/")[0] == (
            "Old is archived. Bring them back to invite people."
        )
        assert "already in your workspace" in admin.refused("post", f"contacts/{colleague.id}/invite/")[0]
        contact = add(bakery)
        for reader in (mia, everything):
            assert reader.call("post", f"contacts/{contact.id}/invite/").status_code == 403
        assert not invitations.called


class TestWhoSeesWhichClient:
    @pytest.fixture
    def riverside(self, make_client):
        return make_client("Riverside")

    @pytest.fixture
    def everyone(self, bakery, riverside, mill, add):
        return [add(client, f"{client.name.lower()}@example.com") for client in (bakery, riverside, mill)]

    def names(self, reader):
        return {client["name"] for client in reader.ok("get", "clients/")}

    def test_the_ones_they_work_for(self, admin, everything, mia, no_money, everyone, riverside, add, make_deal):
        add(None, "alone@example.com")
        make_deal(admin, riverside, owner_id=str(mia.user.id))
        # A deal opens its client only for someone who sees amounts
        Budget.objects.create(workspace=riverside.workspace, client=riverside, owner=no_money.user, number="BUD-9")
        assert self.names(admin) == self.names(everything) == {"Bakery", "Riverside", "Mill"}
        assert (self.names(mia), self.names(no_money)) == ({"Bakery", "Riverside"}, {"Bakery"})
        all_of_them = ["alone@example.com", "bakery@example.com", "mill@example.com", "riverside@example.com"]
        assert sorted(emails(admin)) == sorted(emails(everything)) == all_of_them
        assert sorted(emails(mia)) == ["bakery@example.com", "riverside@example.com"]
        assert emails(no_money) == ["bakery@example.com"]

    def test_the_ones_they_added(self, admin, mia, ws):
        mia.ok("post", "contacts/", {"name": "Ann", "email": "ann@example.com"})
        admin.ok("post", "contacts/", {"name": "Ben", "email": "ben@example.com"})
        assert emails(mia) == ["ann@example.com"]
        WorkspaceMember.objects.filter(member=mia.user).update(money_access="none")
        assert emails(mia) == []

    def test_someone_they_added_at_a_client_they_no_longer_work_for(self, admin, mia, bakery, web):
        data = {"name": "Ben", "email": "ben@example.com", "company_id": str(bakery.id)}
        path = f"contacts/{mia.ok('post', 'contacts/', data)['id']}/"
        assert emails(mia) == ["ben@example.com"]
        ProjectMember.objects.filter(project=web, member=mia.user).update(is_active=False)
        admin.ok("patch", path, {"note": "About to sue us"})
        assert emails(mia) == []
        assert mia.call("get", path).status_code == 404
        assert mia.call("patch", path, {"company_id": None}).status_code == 404

    def test_other_clients_arent_there(self, mia, no_money, mill, add):
        contact = add(mill)
        for reader in (mia, no_money):
            assert reader.call("get", f"clients/{mill.id}/items/").status_code == 404
            assert reader.call("get", f"clients/{mill.id}/files/").status_code == 404
            assert reader.call("get", f"contacts/{contact.id}/").status_code == 404
            assert reader.call("patch", f"contacts/{contact.id}/", {"name": "X"}).status_code == 404
            assert reader.call("get", f"activity/client/{mill.id}/").status_code == 404
            assert reader.call("get", f"activity/client_contact/{contact.id}/").status_code == 404

    def test_guests(self, ws, person, bakery, web, add):
        """A guest role in the project isn't being on the team."""
        contact = add(bakery)
        project_guest = person(money="own", projects=[web], project_role=5)
        assert (self.names(project_guest), emails(project_guest)) == (set(), [])
        guest = person(role=5, projects=[web])
        for path in ("clients/", "contacts/", f"contacts/{contact.id}/"):
            assert guest.call("get", path).status_code == 403

    def test_another_workspace(self, admin, other_ws, add, bakery, make_client):
        turn_on(other_ws, "clients")
        olga = Person(other_ws.owner, base="/api/workspaces/southside")
        contact = add(bakery)
        assert (olga.ok("get", "contacts/")["results"], olga.ok("get", "clients/")) == ([], [])
        for method, path in (("get", ""), ("patch", ""), ("delete", ""), ("post", "invite/")):
            assert olga.call(method, f"contacts/{contact.id}/{path}", {}).status_code == 404
        data = {"name": "Ann", "email": "ann@example.com", "company_id": str(bakery.id)}
        assert olga.refused("post", "contacts/", data) == ("Pick a client you work for.", "company_id")

    def test_many_people_at_once(
        self, admin, everything, mia, no_money, person, everyone, bakery, riverside, make_deal
    ):
        """The same answer as for one."""
        make_deal(admin, riverside, owner_id=str(mia.user.id))
        idle = person(money="own", name="Ida")
        people = [reader.user for reader in (admin, everything, mia, no_money, idle)]
        for company in (bakery, riverside):
            one_by_one = {user.id for user in people if clients_for(user, "northside").filter(pk=company.pk).exists()}
            assert readers_of(company, [user.id for user in people]) == one_by_one
            assert ClientAbout().readers(company, [user.id for user in people], "northside") == one_by_one

    def test_a_budget_for_a_client_they_cant_see(self, admin, mia, mill, make_deal):
        budget = {"name": "Website", "client_id": str(mill.id)}
        assert mia.refused("post", "budgets/", budget) == ("Pick a client you work for.", "client_id")
        make_deal(admin, mill, owner_id=str(mia.user.id))
        assert mia.ok("post", "budgets/", budget)["client_id"] == str(mill.id)

    def test_rules_follow(self, ws, admin, mia, bakery, mill, add):
        """A rule sees what its owner sees, and only tells people who can open the record."""
        here, there = add(bakery), add(mill, "mill@example.com")
        add(None, "alone@example.com")
        assert list(ClientAbout().rows(mia.user, "northside")) == [bakery]
        assert list(ContactAbout().rows(mia.user, "northside")) == [here]
        assert set(ContactAbout().rows(admin.user, "northside")) == {here, there}
        assert ContactAbout().readers(there, [admin.user.id, mia.user.id], "northside") == {admin.user.id}
        looks = [Look("if", 0, "", str(client.id), "client", None) for client in (bakery, mill)]
        assert set(find_things(looks, mia.user, ws)) == {("client", str(bakery.id))}


class TestTheList:
    def test_a_row(self, admin, bakery, add):
        contact = add(bakery, job_title="Owner", phone="555 0100", note="Call after ten", handles_invoices=True)
        assert admin.ok("get", "contacts/") == {
            "results": [
                {
                    "id": str(contact.id),
                    "name": "Cleo Park",
                    "email": "cleo@example.com",
                    "job_title": "Owner",
                    "phone": "555 0100",
                    "note": "Call after ten",
                    "company": {"id": str(bakery.id), "name": "Bakery", "stage": "client"},
                    "portal": "none",
                    "can_approve": True,
                    "handles_invoices": True,
                    "can_edit": True,
                    "can_invite": True,
                }
            ],
            "total": 1,
            "can_add": True,
        }

    def test_notes_need_money(self, mia, no_money, everything, bakery, add):
        contact = add(bakery, note="Call after ten")
        for path in ("contacts/", f"contacts/{contact.id}/"):
            answer = no_money.ok("get", path)
            assert "Call after ten" not in str(answer)
            assert "'note'" not in str(answer)
        assert no_money.ok("get", "contacts/")["can_add"] is False
        for reader, can_invite in ((mia, False), (everything, False)):
            row = reader.ok("get", f"contacts/{contact.id}/")
            assert (row["note"], row["can_edit"], row["can_invite"]) == ("Call after ten", True, can_invite)
        assert no_money.ok("get", f"contacts/{contact.id}/")["can_edit"] is False

    def test_search_filter_and_pages(self, admin, bakery, make_client, add):
        lead, past = make_client("Lakeside", stage="lead"), make_client("Harbor", stage="past")
        add(bakery, "cleo@example.com", "Cleo Park"), add(lead, "ann@lake.example", "Ann Lee")
        add(past, "ben@example.com", "Ben Ray"), add(None, "dan@example.com", "Dan Fox")
        for query, found in {
            "": ["ann@lake.example", "ben@example.com", "cleo@example.com", "dan@example.com"],
            "?search=park": ["cleo@example.com"],
            "?search=lake.ex": ["ann@lake.example"],
            "?search=harb": ["ben@example.com"],
            "?stage=lead": ["ann@lake.example"],
            "?stage=client,none": ["cleo@example.com", "dan@example.com"],
            "?stage=nonsense": [],
            f"?company={past.id}": ["ben@example.com"],
            f"?company={uuid4()}": [],
            "?limit=2&offset=1": ["ben@example.com", "cleo@example.com"],
        }.items():
            assert emails(admin, query) == found, query
        assert admin.ok("get", "contacts/?limit=2")["total"] == 4
        assert admin.call("get", "contacts/?company=soon").status_code == 400

    def test_people_who_joined_go_by_the_name_of_their_account(self, admin, bakery, add):
        add(bakery, "ben@example.com", "Ben Ray")
        cleo = UserFactory(first_name="Cleo", last_name="Park", display_name="cp")
        add(bakery, "c@example.com", "", user=cleo, invited_at="2026-12-01T00:00Z")
        nameless = UserFactory(first_name="", last_name="", display_name="Abe")
        add(bakery, "a@example.com", "Zoe", user=nameless, invited_at="2026-12-01T00:00Z")
        rows = admin.ok("get", "contacts/")["results"]
        assert [row["name"] for row in rows] == ["Abe", "Ben Ray", "Cleo Park"]
        for search, found in {"Park": ["c@example.com"], "abe": ["a@example.com"], "zoe": [], "cp": []}.items():
            assert emails(admin, f"?search={search}") == found, search

    def test_the_module_is_off(self, ws, admin, monkeypatch):
        from plane.utils.modules import turn_off

        turn_off(ws, "sales")
        assert admin.ok("get", "contacts/")["total"] == 0
        turn_off(ws, "clients")
        assert admin.call("get", "contacts/").status_code == 404

    def test_queries_stay_flat(self, admin, bakery, add, django_assert_max_num_queries):
        for number in range(30):
            add(bakery, f"person{number}@example.com")
        with django_assert_max_num_queries(12):
            assert len(emails(admin)) == 30


class TestAddingAndChanging:
    def test_add(self, admin, mia, bakery, invitations):
        data = {"name": " Cleo  Park ", "email": "Cleo@Example.com", "company_id": str(bakery.id), "job_title": "Owner"}
        added = mia.ok("post", "contacts/", data)
        assert (added["name"], added["email"], added["company"]["name"], added["portal"]) == (
            *("Cleo Park", "cleo@example.com"),
            *("Bakery", "none"),
        )
        assert not invitations.called
        alone = mia.ok("post", "contacts/", {"name": "Ann", "email": "ann@example.com", "company_id": None})
        assert alone["company"] is None

    def test_what_cant_be_added(self, admin, mia, no_money, bakery, mill, add):
        add(bakery), add(None, "ann@example.com")
        for data, refusal in [
            ({"email": "x@example.com"}, ("What's their name?", "name")),
            ({"name": "X", "email": "nonsense"}, ("Enter a valid email address.", "email")),
            ({"name": "X"}, ("Enter a valid email address.", "email")),
            (
                {"name": "X", "email": "CLEO@example.com", "company_id": str(bakery.id)},
                ("cleo@example.com is already a contact at Bakery.", "email"),
            ),
            ({"name": "X", "email": "ann@example.com"}, ("ann@example.com is already a contact.", "email")),
            (
                {"name": "X", "email": "x@example.com", "company_id": str(mill.id)},
                ("Pick a client you work for.", "company_id"),
            ),
        ]:
            assert mia.refused("post", "contacts/", data) == refusal
        assert mia.refused("post", "contacts/", {"name": "X", "email": admin.user.email})[1] == "email"
        response = no_money.call("post", "contacts/", {"name": "X", "email": "x@example.com"})
        assert (response.status_code, response.data["detail"]) == (403, "Ask an admin if you need to add people.")

    def test_one_address_at_two_companies(self, admin, bakery, mill):
        for company in (bakery, mill):
            data = {"name": "Cleo", "email": "cleo@example.com", "company_id": str(company.id)}
            assert admin.ok("post", "contacts/", data)["company"]["name"] == company.name

    def test_change(self, admin, mia, everything, no_money, bakery, mill, add):
        contact = add(bakery)
        path = f"contacts/{contact.id}/"
        changed = mia.ok("patch", path, {"job_title": "Owner", "email": "cp@example.com", "note": "Kind"})
        assert (changed["job_title"], changed["email"], changed["note"]) == ("Owner", "cp@example.com", "Kind")
        assert no_money.call("patch", path, {"name": "X"}).status_code == 403
        assert mia.refused("patch", path, {"company_id": str(mill.id)})[1] == "company_id"
        assert everything.ok("patch", path, {"company_id": str(mill.id)})["company"]["name"] == "Mill"
        assert mia.call("get", path).status_code == 404
        assert everything.ok("patch", path, {"company_id": None})["company"] is None

    def test_what_they_may_do_in_the_portal_is_up_to_admins(self, admin, mia, everything, bakery, add):
        contact = add(bakery)
        for someone in (mia, everything):
            response = someone.call("patch", f"contacts/{contact.id}/", {"handles_invoices": True})
            assert response.status_code == 403
        changed = admin.ok("patch", f"contacts/{contact.id}/", {"handles_invoices": True, "can_approve": False})
        assert (changed["handles_invoices"], changed["can_approve"]) == (True, False)

    def test_someone_in_the_portal_stays_who_and_where_they_are(self, admin, bakery, mill, add):
        """Another address could open it for a stranger, and another company would show them someone else's work."""
        contact = add(bakery, invited_at="2026-12-01T00:00Z")
        path = f"contacts/{contact.id}/"
        assert admin.refused("patch", path, {"email": "new@example.com"}) == (
            "Cleo Park was invited at cleo@example.com, so the address stays. Add them again with the new one.",
            "email",
        )
        assert admin.refused("patch", path, {"company_id": str(mill.id)}) == (
            "Cleo Park was invited to the portal of Bakery, so they stay there. Add them at the other client too.",
            "company_id",
        )
        assert admin.ok("patch", path, {"email": "cleo@example.com", "job_title": "Owner"})["job_title"] == "Owner"

    def test_someone_who_is_on_the_team_too_can_still_be_changed(self, admin, mia, bakery, add):
        """The form sends every field, also the ones that stay."""
        contact = add(bakery, email=mia.user.email.upper())
        path, same = f"contacts/{contact.id}/", {"name": "Mia", "email": f" {mia.user.email} "}
        assert admin.ok("patch", path, {**same, "phone": "555 0100"})["phone"] == "555 0100"
        assert "already in your workspace" in admin.refused("patch", path, {"email": admin.user.email})[0]

    def test_a_deal_lets_go_of_someone_who_left_its_client(self, admin, bakery, mill, add, make_deal):
        contact = add(bakery)
        deal = make_deal(admin, bakery, main_contact_id=str(contact.id))
        admin.ok("patch", f"deals/{deal['id']}/", {"main_contact_id": str(contact.id)})
        admin.ok("patch", f"contacts/{contact.id}/", {"company_id": str(mill.id)})
        assert Deal.objects.get().main_contact is None

    def test_delete(self, admin, mia, everything, bakery, add, make_deal, make_item, web):
        user = UserFactory(first_name="Cleo", last_name="Park")
        contact = add(bakery, user=user, invited_at="2026-12-01T00:00Z")
        deal = make_deal(admin, bakery)
        admin.ok("patch", f"deals/{deal['id']}/", {"main_contact_id": str(contact.id)})
        request = ClientWorkItem.objects.create(
            issue=make_item(web), project=web, company=bakery, is_request=True, requested_by=user
        )
        for someone in (mia, everything):
            assert someone.call("delete", f"contacts/{contact.id}/").status_code == 403
        assert admin.call("delete", f"contacts/{contact.id}/").status_code == 204
        assert admin.call("get", f"contacts/{contact.id}/").status_code == 404
        assert admin.ok("get", f"deals/{deal['id']}/")["main_contact"] is None
        request.refresh_from_db()
        assert request.requested_by == user

    def test_history_has_no_names_or_addresses(self, admin, bakery, add):
        """It can't be changed later, and people can ask to be forgotten."""
        data = {"name": "Cleo Park", "email": "cleo@example.com", "company_id": str(bakery.id), "note": "Kind"}
        contact = admin.ok("post", "contacts/", data)
        admin.ok("patch", f"contacts/{contact['id']}/", {"name": "Cleo Lee", "email": "lee@example.com", "note": ""})
        rows = RecordActivity.objects.filter(record_type="client_contact").order_by("created_at")
        assert [(row.verb, row.field) for row in rows][0] == ("created", "")
        assert {row.field for row in rows if row.verb == "updated"} == {"name", "email", "note"}
        assert not [row for row in rows if row.old_value or row.new_value]
