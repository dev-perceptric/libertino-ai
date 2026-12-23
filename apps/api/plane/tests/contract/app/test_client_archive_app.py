# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

# The imported fixtures are used by name
# ruff: noqa: F401, F811

"""Archiving a client closes their portal and keeps everything else."""

import pytest
from django.core import mail
from django.utils import timezone

from plane.db.models import (
    ClientCompany,
    ClientCompanyProject,
    ClientContact,
    ClientWorkItem,
    ProjectUpdate,
)
from plane.tests.northside import (
    BASE,
    PORTAL,
    add_contact,
    add_item,
    admin,
    at_once,
    bakery,
    brand,
    cleo,
    client_for,
    dana,
    eager,
    item,
    log_hours,
    lumen,
    make_company,
    make_project,
    other_ws,
    person,
    share,
    web,
    ws,
)
from plane.utils.client_portal import companies_for_project

pytestmark = [pytest.mark.contract, pytest.mark.django_db]


def _url(company):
    return f"{BASE}/clients/{company.id}/archive/"


class TestArchive:
    def test_archived_client_loses_the_portal(self, admin, cleo, bakery, item):
        share(item, bakery)
        portal = client_for(cleo)
        assert portal.get(f"{PORTAL}/items/").status_code == 200

        response = admin.post(_url(bakery))
        assert response.status_code == 200 and response.data["archived_at"]
        assert (response.data["id"], response.data["name"]) == (str(bakery.id), "Bakery")
        assert portal.get(f"{PORTAL}/").status_code == 404
        assert portal.get(f"{PORTAL}/items/").status_code == 404
        assert portal.get("/api/portal/").data == []

    def test_bringing_back_restores_access(self, admin, cleo, bakery, item):
        row = share(item, bakery)
        admin.post(_url(bakery))
        response = admin.delete(_url(bakery))
        assert response.status_code == 200 and response.data["archived_at"] is None
        assert len(response.data["contacts"]) == 1
        portal = client_for(cleo)
        assert portal.get(f"{PORTAL}/items/{row.id}/").status_code == 200
        assert [portal["workspace_slug"] for portal in portal.get("/api/portal/").data] == ["northside"]

    def test_twice_changes_nothing(self, admin, bakery):
        first = admin.post(_url(bakery)).data["archived_at"]
        again = admin.post(_url(bakery))
        assert (again.status_code, again.data["archived_at"]) == (200, first)
        admin.delete(_url(bakery))
        assert admin.delete(_url(bakery)).status_code == 200

    def test_the_other_client_of_the_same_person_stays(self, admin, cleo, bakery, lumen, item, brand):
        add_contact(lumen, "Cleo Park", user=cleo)
        share(item, bakery)
        share(add_item(brand, "Colors and type"), lumen)
        admin.post(_url(bakery))
        portal = client_for(cleo)
        assert [row["name"] for row in portal.get(f"{PORTAL}/items/").data] == ["Colors and type"]
        assert [row["name"] for row in portal.get(f"{PORTAL}/").data["companies"]] == ["Lumen"]

    def test_open_invitations_stop_working(self, admin, bakery):
        contact = ClientContact.objects.create(company=bakery, email="new@bakery.test", invited_at=timezone.now())
        url = f"{PORTAL}/join/?token={contact.token}"
        assert client_for(None).get(url).status_code == 200
        admin.post(_url(bakery))
        assert client_for(None).get(url).status_code == 404

    def test_nobody_is_invited(self, admin, bakery, eager):
        waiting = ClientContact.objects.create(company=bakery, email="new@bakery.test")
        admin.post(_url(bakery))
        contacts = f"{BASE}/clients/{bakery.id}/contacts/"
        for url, data in ((contacts, {"email": "more@bakery.test"}), (f"{contacts}{waiting.id}/", {})):
            response = admin.post(url, data, format="json")
            assert response.status_code == 400
            assert response.data["error"] == "Bakery is archived. Bring them back to invite people."
        assert mail.outbox == [] and ClientContact.objects.count() == 1
        token = waiting.token
        waiting.refresh_from_db()
        assert waiting.token == token
        admin.delete(_url(bakery))
        assert admin.post(contacts, {"email": "more@bakery.test"}, format="json").status_code == 201

    def test_the_portal_says_why_it_is_closed(self, admin, ws, cleo, bakery, item):
        admin.post(_url(bakery))
        response = client_for(cleo).get(f"{PORTAL}/")
        assert response.status_code == 404
        assert response.data == {"detail": "Portal not found", "closed_for": "Bakery", "workspace_name": ws.name}

    def test_strangers_do_not_hear_about_it(self, admin, person, dana, bakery):
        admin.post(_url(bakery))
        for user in (dana, person(role=5)):
            assert "Bakery" not in str(client_for(user).get(f"{PORTAL}/").data)

    def test_hours_keep_their_client(self, admin, bakery, item):
        log_hours(item, minutes=90)
        admin.post(_url(bakery))
        report = admin.get(f"{BASE}/time/", {"start": "2026-12-01", "end": "2026-12-31"}).json()
        assert str(bakery.id) in str(report)
        assert admin.get(f"{BASE}/projects/{item.project_id}/issues/{item.id}/time/").data["client_name"] == "Bakery"

    def test_nothing_new_is_shared(self, admin, bakery, web):
        ClientCompany.objects.filter(pk=bakery.id).update(shares_new_work=True)
        add_item(web, "Seen")
        admin.post(_url(bakery))
        add_item(web, "Not seen")
        assert [row.issue.name for row in ClientWorkItem.objects.all()] == ["Seen"]
        assert not companies_for_project(web.id).exists()

    def test_work_does_not_slide_to_the_other_client(self, admin, bakery, lumen, web):
        """Work in a project of two clients isn't shared by itself. Archiving one of them doesn't change that."""
        ClientCompanyProject.objects.create(company=lumen, project=web)
        ClientCompany.objects.filter(pk=lumen.id).update(shares_new_work=True)
        admin.post(_url(bakery))
        add_item(web, "For whom?")
        assert not ClientWorkItem.objects.exists()

    def test_the_preview_shows_nothing_either(self, admin, bakery, item):
        share(item, bakery)
        admin.post(_url(bakery))
        assert admin.get(f"{PORTAL}/items/", {"preview": str(bakery.id)}).data == []

    def test_nothing_is_sent_to_them(self, admin, bakery, cleo, item, eager):
        share(item, bakery)
        url = f"{BASE}/projects/{item.project_id}/issues/{item.id}/client/reviews/"
        round_id = admin.post(url, {"note": "Version 1"}, format="json").data["item"]["rounds"][0]["id"]
        admin.post(_url(bakery))
        mail.outbox.clear()
        reminded = admin.post(f"{url}{round_id}/remind/")
        assert (reminded.status_code, "archived" in reminded.data["error"]) == (400, True)
        admin.delete(f"{url}{round_id}/")
        sent = admin.post(url, {"note": "Version 2"}, format="json")
        assert (sent.status_code, "archived" in sent.data["error"]) == (400, True)
        assert mail.outbox == []

    def test_their_old_work_is_not_opened_to_a_new_client(self, admin, bakery, web, item):
        """The work in an archived client's project may be about them, so it isn't shared in one go."""
        admin.post(_url(bakery))
        data = {"name": "Newcomer", "email": "n@new.test", "project_id": str(web.id)}
        refused = admin.post(f"{BASE}/clients/", {**data, "share_existing": True}, format="json")
        assert refused.status_code == 400
        created = admin.post(f"{BASE}/clients/", data, format="json")
        assert (created.status_code, created.data["shares_new_work"]) == (201, False)

    def test_the_name_stays_taken(self, admin, bakery):
        admin.post(_url(bakery))
        response = admin.post(f"{BASE}/clients/", {"name": "Bakery", "email": "a@bakery.test"}, format="json")
        assert (response.status_code, response.data["field"]) == (400, "name")

    def test_the_list_says_who_is_archived(self, admin, bakery, lumen):
        admin.post(_url(bakery))
        rows = {row["name"]: row["archived_at"] for row in admin.get(f"{BASE}/clients/").data}
        assert rows["Bakery"] is not None and rows["Lumen"] is None

    def test_an_update_for_an_archived_client_stays_as_it_is(self, admin, ws, bakery, web):
        """The team still sees who an earlier update was for."""
        update = ProjectUpdate.objects.create(
            project=web, author=ws.owner, health="on_track", text="Going well", company=bakery
        )
        admin.post(_url(bakery))
        update.refresh_from_db()
        assert update.company_id == bakery.id


class TestAccess:
    @pytest.mark.parametrize("role, project_role", [(15, 20), (15, 15), (5, 5)])
    def test_only_workspace_admins(self, bakery, web, person, role, project_role):
        client = client_for(person(role=role, projects=[web], project_role=project_role))
        assert client.post(_url(bakery)).status_code == 403
        assert client.delete(_url(bakery)).status_code == 403
        bakery.refresh_from_db()
        assert bakery.archived_at is None

    def test_clients_cannot(self, bakery, cleo):
        assert client_for(cleo).delete(_url(bakery)).status_code == 403

    def test_other_workspaces_stay_apart(self, admin, other_ws):
        assert admin.post(_url(other_ws.company)).status_code == 404
        assert admin.post(f"/api/workspaces/southside/clients/{other_ws.company.id}/archive/").status_code == 403
        other_ws.company.refresh_from_db()
        assert other_ws.company.archived_at is None


@pytest.mark.django_db(transaction=True)
def test_two_admins_at_once(admin, ws, bakery):
    answers = at_once(lambda: admin.post(_url(bakery)), lambda: client_for(ws.owner).post(_url(bakery)))
    assert [answer.status_code for answer in answers] == [200, 200]
    assert answers[0].data["archived_at"] == answers[1].data["archived_at"]
