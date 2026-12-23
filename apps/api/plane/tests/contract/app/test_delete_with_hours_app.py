# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

# The imported fixtures are used by name
# ruff: noqa: F401, F811

"""A project or client that has hours can be closed or archived. It can't be deleted."""

from threading import Event
from unittest import mock

import pytest
from django.db import connection, transaction
from django.utils import timezone

from plane.bgtasks.deletion_task import soft_delete_related_objects
from plane.db.models import (
    ClientCompany,
    ClientCompanyProject,
    ClientContact,
    DeployBoard,
    Project,
    TimeEntry,
    Timer,
    UserFavorite,
)
from plane.tests.northside import (
    BASE,
    add_item,
    admin,
    at_once,
    bakery,
    brand,
    cleo,
    client_for,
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
from plane.utils.closing import delete_record

pytestmark = [pytest.mark.contract, pytest.mark.django_db]


@pytest.fixture
def entry(item):
    return log_hours(item)


def _delete_project(client, project):
    return client.delete(f"{BASE}/projects/{project.id}/")


def _delete_client(client, company):
    return client.delete(f"{BASE}/clients/{company.id}/")


class TestProjects:
    def test_project_with_hours_stays(self, admin, web, entry):
        response = _delete_project(admin, web)
        assert response.status_code == 400
        assert response.data["blocked_by"] == ["hours"]
        assert "Close it instead" in response.data["error"]
        assert Project.objects.filter(pk=web.id).exists() and TimeEntry.objects.count() == 1

    def test_hours_of_a_deleted_work_item_still_count(self, admin, web, item, entry):
        item.delete()
        soft_delete_related_objects("db", "issue", item.pk)
        assert _delete_project(admin, web).status_code == 400

    def test_nothing_goes_when_it_is_refused(self, admin, ws, web, entry):
        UserFavorite.objects.create(
            user=ws.owner, workspace=ws, project=web, entity_type="project", entity_identifier=web.id
        )
        DeployBoard.objects.create(project=web, workspace=ws, entity_name="project", entity_identifier=web.id)
        with mock.patch("plane.app.views.project.base.webhook_activity") as webhook:
            assert _delete_project(admin, web).status_code == 400
        assert not webhook.delay.called
        assert UserFavorite.objects.count() == 1 and DeployBoard.objects.count() == 1

    def test_project_without_hours_is_deleted(self, admin, ws, web, item):
        UserFavorite.objects.create(
            user=ws.owner, workspace=ws, project=web, entity_type="project", entity_identifier=web.id
        )
        with mock.patch("plane.app.views.project.base.webhook_activity") as webhook:
            assert _delete_project(admin, web).status_code == 204
        assert webhook.delay.call_count == 1
        assert not Project.objects.filter(pk=web.id).exists()
        assert not UserFavorite.objects.exists()

    @pytest.mark.parametrize("running", [True, False])
    def test_a_timer_that_is_not_saved_yet(self, admin, ws, web, item, running):
        fields = {"running_since": timezone.now()} if running else {"seconds": 600}
        Timer.objects.create(issue=item, project=web, user=ws.owner, **fields)
        response = _delete_project(admin, web)
        assert response.status_code == 400
        assert response.data["blocked_by"] == ["timers"]
        assert "timer" in response.data["error"] and "hours" not in response.data["error"]
        # A timer of a deleted work item can't be saved anymore
        item.delete()
        assert _delete_project(admin, web).status_code == 204

    def test_deleted_hours_do_not_block(self, admin, web, entry):
        entry.delete()
        assert _delete_project(admin, web).status_code == 204

    def test_an_archived_project_with_hours_stays(self, admin, web, entry):
        Project.objects.filter(pk=web.id).update(archived_at=timezone.now())
        response = _delete_project(admin, web)
        assert response.status_code == 400
        assert "archived projects" in response.data["error"]

    @pytest.mark.parametrize("role, project_role, expected", [(15, 20, 400), (15, 15, 403), (5, 5, 403)])
    def test_who_gets_which_answer(self, web, entry, person, role, project_role, expected):
        user = person(role=role, projects=[web], project_role=project_role)
        assert _delete_project(client_for(user), web).status_code == expected

    def test_other_workspaces_stay_apart(self, admin, other_ws):
        """Knowing the id of someone else's project isn't enough, whichever address it's put in."""
        log_hours(other_ws.item)
        assert _delete_project(admin, other_ws.project).status_code == 404
        assert admin.delete(f"/api/workspaces/southside/projects/{other_ws.project.id}/").status_code == 403

    def test_patch_cannot_archive(self, admin, web):
        admin.patch(f"{BASE}/projects/{web.id}/", {"archived_at": "2026-12-01T00:00:00Z"}, format="json")
        web.refresh_from_db()
        assert web.archived_at is None


class TestClients:
    def test_client_with_hours_stays(self, admin, bakery, cleo, entry):
        response = _delete_client(admin, bakery)
        assert response.status_code == 400
        assert response.data["blocked_by"] == ["hours"]
        assert "Archive them instead" in response.data["error"]
        assert ClientCompany.objects.filter(pk=bakery.id).exists()
        assert ClientContact.objects.filter(company=bakery).exists()

    def test_client_without_hours_is_deleted(self, admin, bakery, cleo, item):
        assert _delete_client(admin, bakery).status_code == 204
        assert not ClientCompany.objects.exists() and not ClientContact.objects.exists()

    def test_with_two_clients_only_the_one_with_hours_stays(self, admin, web, item, bakery, lumen):
        ClientCompanyProject.objects.create(company=lumen, project=web)
        share(item, bakery)
        log_hours(item)
        assert _delete_client(admin, lumen).status_code == 204
        assert _delete_client(admin, bakery).status_code == 400

    def test_a_timer_for_this_client(self, admin, ws, web, item, bakery, lumen):
        ClientCompanyProject.objects.create(company=lumen, project=web)
        share(item, bakery)
        Timer.objects.create(issue=item, project=web, user=ws.owner, seconds=600)
        assert _delete_client(admin, lumen).status_code == 204
        response = _delete_client(admin, bakery)
        assert (response.status_code, response.data["blocked_by"]) == (400, ["timers"])

    def test_archived_client_with_hours_stays(self, admin, bakery, entry):
        ClientCompany.objects.filter(pk=bakery.id).update(archived_at=timezone.now())
        response = _delete_client(admin, bakery)
        assert response.status_code == 400
        assert "archived clients" in response.data["error"]

    def test_other_workspaces_and_other_roles(self, admin, other_ws, bakery, person, web):
        assert _delete_client(admin, other_ws.company).status_code == 404
        assert _delete_client(client_for(person(projects=[web], project_role=20)), bakery).status_code == 403
        assert _delete_client(client_for(person(role=5, projects=[web])), bakery).status_code == 403


@pytest.mark.django_db(transaction=True)
class TestAtTheSameMoment:
    def test_hours_that_are_just_being_saved_are_seen(self, admin, web, item):
        """The delete waits for the hours, then finds them."""
        logged, answer = Event(), {}

        def log():
            with transaction.atomic():
                log_hours(item)
                logged.set()
                # Long enough for the delete to get to its check
                with connection.cursor() as cursor:
                    cursor.execute("SELECT pg_sleep(1.5)")

        def delete():
            logged.wait(10)
            answer["status"] = _delete_project(admin, web).status_code

        assert at_once(log, delete) == [None, None]
        assert answer["status"] == 400
        assert Project.objects.filter(pk=web.id).exists()

    def test_hours_for_a_project_that_is_being_deleted_are_refused(self, web, item):
        """Hours that come a moment too late aren't lost without a word."""
        deleting = Event()

        def delete():
            with transaction.atomic():
                delete_record(web)
                deleting.set()
                with connection.cursor() as cursor:
                    cursor.execute("SELECT pg_sleep(1)")

        def log():
            deleting.wait(10)
            log_hours(item)

        assert isinstance(at_once(delete, log)[1], Project.DoesNotExist)
        assert not TimeEntry.objects.exists()
