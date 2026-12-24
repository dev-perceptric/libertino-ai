# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Starting the work of a won deal: a project, the dates of the budget and the invitations, in one go."""

from datetime import date
from decimal import Decimal
from unittest import mock

import pytest

from plane.bgtasks.client_portal_task import client_invitation_email
from plane.bgtasks.deal_task import start_work_task
from plane.db.models import (
    Budget,
    BudgetPeriod,
    ClientCompany,
    ClientCompanyProject,
    ClientContact,
    ClientWorkItem,
    Deal,
    DealMember,
    DealStep,
    Intake,
    Project,
    ProjectMember,
    ProjectTemplate,
    Service,
    ServicePeriod,
)
from plane.tests.contract.app.budget.conftest import Person
from plane.tests.factories import ProjectFactory, ProjectMemberFactory
from plane.tests.team import while_open
from plane.utils import deal_start
from plane.utils import deals as deal_changes
from plane.utils.modules import turn_off
from plane.utils.project_template_starters import starter_content

pytestmark = [pytest.mark.contract, pytest.mark.django_db]

DESIGN = {"name": "Design", "quantity": "30", "price": "100"}
HOSTING = {"name": "Hosting", "billing": "fixed", "quantity": "1", "price": "200"}


def url(deal, *path):
    return "/".join(["deals", deal["id"], *path, ""])


def answers(**fields):
    return {"project_name": "New website", "starts_on": "2027-01-01", **fields}


def win(person, deal, **start):
    return person.call("post", url(deal, "win"), {"start": answers(**start)})


@pytest.fixture(autouse=True)
def december(clock):
    clock("2026-12-15T12:00:00Z")


@pytest.fixture
def cleo(bakery):
    return ClientContact.objects.create(company=bakery, email="cleo@example.com", name="Cleo Park")


@pytest.fixture
def invitations(monkeypatch):
    sent = mock.Mock()
    monkeypatch.setattr(client_invitation_email, "delay", sent)
    return sent


@pytest.fixture
def retainer(make_deal):
    """A deal with 30 hours and hosting each month."""

    def make(person, months=12, lines=(DESIGN, HOSTING), **fields):
        deal = make_deal(person, lines=lines, **fields)
        return person.ok("put", url(deal, "kind"), {"kind": "retainer", "months": months})

    return make


class TestEverythingAtOnce:
    def test_a_new_project(
        self, admin, mia, noor, ws, make_client, retainer, cleo, invitations, django_capture_on_commit_callbacks
    ):
        lead = make_client("Riverside", stage="lead", shares_new_work=True)
        ClientContact.objects.update(company=lead)
        deal = retainer(mia, client=None, client_name="Lakeside")
        Deal.objects.update(client=lead)
        Budget.objects.update(client=lead)
        with django_capture_on_commit_callbacks(execute=True):
            won = win(mia, deal, lead_id=str(noor.user.id), contact_ids=[str(cleo.id)])
        assert won.status_code == 200, won.data
        project = Project.objects.get(name="New website")
        assert (won.data["state"], won.data["project"]) == ("won", {"id": str(project.id), "name": "New website"})
        assert won.data["started_at"] is not None
        [step] = won.data["steps"]
        assert (step["kind"], step["done_at"] is not None) == ("start_work", True)
        assert (project.project_lead, project.workspace) == (noor.user, ws)
        roles = ProjectMember.objects.filter(project=project).values_list("member__first_name", "role")
        assert dict(roles) == {"Mia": 20, "Noor": 20}
        lead.refresh_from_db()
        assert (lead.stage, lead.request_project) == ("client", project)
        assert ClientCompanyProject.objects.get(company=lead).project == project
        assert Intake.objects.filter(project=project).exists()
        budget = Budget.objects.get()
        assert (budget.state, budget.project, budget.starts_on, budget.ends_on) == (
            *("active", project),
            *(date(2027, 1, 1), date(2027, 12, 31)),
        )
        cleo.refresh_from_db()
        assert cleo.invited_at is not None
        invitations.assert_called_once_with(str(cleo.id), str(mia.user.id))

    def test_later(self, mia, noor, make_deal):
        deal = make_deal(mia)
        assert mia.refused("post", url(deal, "start"), answers())[0] == "This deal isn't won yet."
        mia.ok("post", url(deal, "win"), {"start": None})
        DealMember.objects.create(deal_id=deal["id"], user=noor.user)
        assert noor.call("post", url(deal, "start"), answers()).status_code == 403
        started = mia.ok("post", url(deal, "start"), answers())
        assert (started["project"]["name"], started["steps"][0]["done_at"] is not None) == ("New website", True)
        again = mia.call("post", url(deal, "start"), answers(project_name="Another"))
        assert (again.status_code, again.data["code"], again.data["error"]) == (
            *(409, "already_started"),
            "The work on this deal has started already.",
        )
        assert again.data["deal"]["project"]["name"] == "New website"
        assert not Project.objects.filter(name="Another").exists()

    @pytest.mark.parametrize(
        "broken", ["_link", "rearrange_periods", "invite_contact", "record_activity", "make_project"]
    )
    def test_any_failure_saves_nothing(
        self, broken, mia, retainer, cleo, invitations, monkeypatch, django_capture_on_commit_callbacks
    ):
        deal = retainer(mia)
        projects, members = Project.objects.count(), ProjectMember.objects.count()
        monkeypatch.setattr(deal_start, broken, mock.Mock(side_effect=RuntimeError))
        with django_capture_on_commit_callbacks(execute=True):
            assert win(mia, deal, contact_ids=[str(cleo.id)]).status_code == 500
        cleo.refresh_from_db()
        assert (Deal.objects.get().stage.kind, Budget.objects.get().state) == ("open", "proposed")
        assert (Project.objects.count(), ProjectMember.objects.count()) == (projects, members)
        assert (cleo.invited_at, invitations.called, DealStep.objects.count()) == (None, False, 0)

    def test_a_deal_without_services(self, mia, make_deal):
        deal = make_deal(mia)
        assert mia.ok("get", url(deal, "start"))["has_services"] is False
        assert win(mia, deal).status_code == 200
        assert mia.ok("get", f"budgets/{deal['budget_id']}/")["lines"] == []


class TestTheDates:
    @pytest.mark.parametrize(
        ("starts_on", "months", "ends_on"),
        [
            ("2027-01-01", 12, date(2027, 12, 31)),
            ("2027-01-15", 12, date(2027, 12, 31)),
            ("2027-01-31", 1, date(2027, 1, 31)),
            ("2027-11-15", 3, date(2028, 1, 31)),
            ("2028-02-10", 1, date(2028, 2, 29)),
            ("2027-01-15", None, None),
        ],
    )
    def test_the_last_day(self, mia, retainer, starts_on, months, ends_on):
        assert win(mia, retainer(mia, months), starts_on=starts_on).status_code == 200
        budget = Budget.objects.get()
        assert (str(budget.starts_on), budget.ends_on) == (starts_on, ends_on)

    def test_the_first_month_both_ways(self, mia, retainer):
        deal = retainer(mia)
        choices = mia.ok("get", url(deal, "start") + "?starts_on=2027-01-15")
        assert choices["first_month"] == {
            **{"starts_on": date(2027, 1, 15), "days": 17, "of_days": 31},
            **{"full": "3200.00", "by_day": "1754.68"},
        }
        assert mia.ok("get", url(deal, "start") + "?starts_on=2027-01-01")["first_month"] is None
        assert mia.refused("get", url(deal, "start") + "?starts_on=soon") == ("Pick a date.", "starts_on")
        assert mia.ok("get", url(deal))["counts_as"] == "38400.00"

    @pytest.mark.parametrize(("is_by_day", "price"), [(True, "1754.68"), (False, "3200.00")])
    def test_the_month_that_opens(self, mia, retainer, clock, is_by_day, price):
        deal = retainer(mia)
        clock("2027-01-20T12:00:00Z")
        assert win(mia, deal, starts_on="2027-01-15", is_first_by_day=is_by_day).status_code == 200
        budget = mia.ok("get", f"budgets/{deal['budget_id']}/")
        assert (budget["period"]["starts_on"], budget["total"]) == (date(2027, 1, 15), price)

    def test_unused_hours_move_from_the_first_month_on(self, mia, retainer, clock):
        """What was set on the deal counts from the day the work starts."""
        deal, line = retainer(mia, lines=[DESIGN]), Service.objects.get()
        path = f"budgets/{deal['budget_id']}/lines/{line.id}/"
        mia.ok("patch", path, {"version": line.version, "unused": "roll_over"})
        clock("2027-01-20T12:00:00Z")
        assert win(mia, deal, starts_on="2027-01-01").status_code == 200
        assert ServicePeriod.objects.get().unused == "roll_over"

    def test_a_month_that_was_open_already(self, mia, retainer, clock):
        """The first day was picked on the budget before the work was started, so its month is there."""
        deal = retainer(mia, lines=[DESIGN])
        clock("2027-01-20T12:00:00Z")
        mia.ok("post", url(deal, "win"), {"start": None})
        mia.ok("patch", f"budgets/{deal['budget_id']}/", {"starts_on": "2027-01-15"})
        assert ServicePeriod.objects.get().quantity == 30
        mia.ok("post", url(deal, "start"), answers(starts_on="2027-01-15", is_first_by_day=True))
        assert ServicePeriod.objects.get().quantity == Decimal("16.45")

    def test_a_retainer_that_has_time_already(self, mia, web, item, retainer, clock):
        deal = retainer(mia, lines=[DESIGN])
        clock("2027-01-20T12:00:00Z")
        mia.ok("post", url(deal, "win"), {"start": None})
        path = f"budgets/{deal['budget_id']}/"
        dates = {"starts_on": "2027-01-15", "ends_on": "2027-06-30", "is_first_by_day": True}
        mia.ok("patch", path, {**dates, "project_id": str(web.id)})
        line = Service.objects.get()
        mia.logged(item, date="2027-01-18", service_id=str(line.id))
        for query in ("", "?starts_on=2027-02-01"):
            choices = mia.ok("get", url(deal, "start") + query)
            assert (choices["starts_on"], choices["is_first_day_fixed"], choices["first_month"]) == (
                *(date(2027, 1, 15), True),
                None,
            )
        start = {"project_id": str(web.id), "project_name": ""}
        assert mia.refused("post", url(deal, "start"), answers(**start, starts_on="2027-02-01")) == (
            "This retainer has already started, so its first day stays as it is.",
            "starts_on",
        )
        started = mia.ok("post", url(deal, "start"), answers(**start, starts_on="2027-01-15"))
        assert started["started_at"] is not None
        budget = Budget.objects.get()
        # What was agreed on the budget in the meantime stays
        assert (budget.starts_on, budget.ends_on, budget.is_first_by_day) == (
            *(date(2027, 1, 15), date(2027, 6, 30)),
            True,
        )
        assert ServicePeriod.objects.get().quantity == Decimal("16.45")

    def test_the_first_day_of_the_budget_is_suggested(self, mia, retainer):
        deal = retainer(mia)
        mia.ok("post", url(deal, "win"), {"start": None})
        dates = {"starts_on": "2027-02-10", "is_first_by_day": True}
        mia.ok("patch", f"budgets/{deal['budget_id']}/", dates)
        choices = mia.ok("get", url(deal, "start"))
        assert (choices["starts_on"], choices["is_first_day_fixed"], choices["is_first_by_day"]) == (
            *(date(2027, 2, 10), False),
            True,
        )
        assert choices["first_month"]["days"] == 19
        assert mia.ok("get", url(deal, "start") + "?starts_on=2027-03-01")["starts_on"] == date(2027, 3, 1)
        # Nobody worked on it yet, so another day still works
        mia.ok("post", url(deal, "start"), answers(starts_on="2027-03-01"))
        assert Budget.objects.get().ends_on == date(2028, 2, 29)

    def test_days_that_dont_work(self, mia, retainer):
        deal = retainer(mia)
        for day, error in [
            ("2020-01-01", "Pick a first day within the last three years."),
            ("2099-01-01", "Pick a first day within the next ten years."),
            ("9999-12-31", "Pick a first day within the next ten years."),
            (None, "Pick a date."),
        ]:
            response = win(mia, deal, starts_on=day)
            assert (response.status_code, response.data["error"], response.data["field"]) == (400, error, "starts_on")
        assert Deal.objects.get().stage.kind == "open"

    def test_a_one_off_has_no_last_day(self, mia, make_deal):
        win(mia, make_deal(mia, lines=[DESIGN]), starts_on="2020-01-01")
        budget = Budget.objects.get()
        assert (budget.starts_on, budget.ends_on, BudgetPeriod.objects.count()) == (date(2020, 1, 1), None, 0)


class TestWhatTheWizardKnows:
    def test_its_answers(self, mia, web, bakery, cleo, make_deal):
        ClientContact.objects.create(company=bakery, email=mia.user.email, name="On the team")
        ClientContact.objects.create(company=bakery, email="ann@example.com", invited_at="2026-12-01T00:00Z")
        deal = make_deal(mia)
        mia.ok("patch", url(deal), {"main_contact_id": str(cleo.id)})
        assert mia.ok("get", url(deal, "start")) == {
            "project_name": "New website",
            "projects": [{"id": str(web.id), "name": "Project WEB", "is_clients": True, "can_set_lead": False}],
            "project_id": None,
            "lead_id": str(mia.user.id),
            "starts_on": date(2026, 12, 15),
            "is_first_day_fixed": False,
            "is_first_by_day": False,
            "client_sees_new_work": False,
            "has_services": False,
            "contacts": [{"id": str(cleo.id), "name": "Cleo Park", "email": "cleo@example.com", "is_main": True}],
            "first_month": None,
        }

    def test_a_taken_name(self, mia, ws, make_deal):
        ProjectFactory(workspace=ws, name="New website", identifier="TAKEN")
        deal = make_deal(mia)
        assert mia.ok("get", url(deal, "start"))["project_name"] == "New website 2"
        response = win(mia, deal)
        assert (response.status_code, response.data) == (
            400,
            {"error": "There's already a project called New website. Pick another name.", "field": "project_name"},
        )
        assert win(mia, deal, project_name="").data["field"] == "project_name"
        assert win(mia, deal, project_name="New website 2").status_code == 200

    def test_which_projects(self, mia, noor, ws, web, make_project, make_client, make_deal):
        free, theirs, old, guest, not_hers = (make_project(key) for key in ("FREE", "THEIR", "OLD", "GUEST", "NOT"))
        make_client("Mill", theirs)
        for project in (free, theirs, old):
            ProjectMemberFactory(project=project, workspace=ws, member=mia.user, role=15)
        ProjectMemberFactory(project=guest, workspace=ws, member=mia.user, role=5)
        Project.objects.filter(pk=old.pk).update(archived_at="2026-12-01T00:00Z")
        deal = make_deal(mia)
        rows = mia.ok("get", url(deal, "start"))["projects"]
        assert [(row["id"], row["is_clients"]) for row in rows] == [(str(web.id), True), (str(free.id), False)]
        for project in (theirs, old, guest, not_hers):
            response = win(mia, deal, project_id=str(project.id))
            assert (response.status_code, response.data) == (
                400,
                {"error": "Pick a project you work in that has no other client.", "field": "project_id"},
            )
        assert win(mia, deal, project_id=str(free.id)).status_code == 200
        assert Budget.objects.get().project == free
        assert ClientCompanyProject.objects.filter(project=free).count() == 1

    def test_a_project_of_another_workspace(self, admin, mia, other_ws, make_deal):
        project = ProjectFactory(workspace=other_ws, name="Theirs", identifier="THR")
        ProjectMemberFactory(project=project, workspace=other_ws, member=mia.user, role=20)
        deal = make_deal(mia)
        assert win(mia, deal, project_id=str(project.id)).data["field"] == "project_id"
        assert win(mia, deal, lead_id=str(other_ws.owner_id)).data == {
            **{"error": "Pick someone from the team.", "field": "lead_id"},
        }

    def test_nobody_makes_themselves_admin_of_a_project(self, admin, mia, web, make_deal):
        """Picking a project is for its team. Who leads it stays up to the people who run it."""
        deal = make_deal(mia)
        response = win(mia, deal, project_id=str(web.id), lead_id=str(mia.user.id))
        assert (response.status_code, response.data) == (
            400,
            {"error": "Only an admin of Project WEB can change who leads it.", "field": "lead_id"},
        )
        assert win(mia, deal, project_id=str(web.id)).status_code == 200
        assert ProjectMember.objects.get(project=web, member=mia.user).role == 15
        other = make_deal(admin, name="Shop")
        assert win(admin, other, project_id=str(web.id), lead_id=str(mia.user.id)).status_code == 200
        web.refresh_from_db()
        assert (web.project_lead, ProjectMember.objects.get(project=web, member=mia.user).role) == (mia.user, 20)

    def test_only_uninvited_people_of_this_client(self, mia, bakery, make_client, cleo, invitations, make_deal):
        ann = ClientContact.objects.create(company=make_client("Mill"), email="ann@example.com")
        ben = ClientContact.objects.create(company=bakery, email="ben@example.com", invited_at="2026-12-01T00:00Z")
        team = ClientContact.objects.create(company=bakery, email=mia.user.email)
        deal = make_deal(mia)
        for contact in (ann, ben, team):
            response = win(mia, deal, contact_ids=[str(cleo.id), str(contact.id)])
            assert (response.status_code, response.data) == (
                400,
                {"error": "Someone you ticked can't be invited. Check the list and try again.", "field": "contact_ids"},
            )
        assert not ClientContact.objects.filter(invited_at__isnull=False).exclude(pk=ben.pk).exists()

    def test_nobody_is_invited_while_the_portal_is_off(self, mia, ws, cleo, invitations, make_deal):
        turn_off(ws, "clients")
        deal = make_deal(mia)
        assert mia.ok("get", url(deal, "start"))["contacts"] == []
        response = win(mia, deal, contact_ids=[str(cleo.id)])
        assert (response.status_code, response.data["field"]) == (400, "contact_ids")
        assert win(mia, deal).status_code == 200

    def test_an_archived_client(self, mia, make_deal):
        deal = make_deal(mia)
        ClientCompany.objects.update(archived_at="2026-12-01T00:00Z")
        assert win(mia, deal).data["error"] == "Bakery is archived. Restore the client first."
        assert mia.call("post", url(deal, "win"), {"start": None}).status_code == 200

    def test_who_sees_it(self, admin, mia, noor, make_deal):
        deal = make_deal(mia)
        assert noor.call("get", url(deal, "start")).status_code == 404
        DealMember.objects.create(deal_id=deal["id"], user=noor.user)
        assert noor.call("get", url(deal, "start")).status_code == 403
        assert admin.ok("get", url(deal, "start"))["lead_id"] == str(mia.user.id)

    def test_reopen_and_win_again_suggests_the_project(self, mia, make_deal):
        deal = make_deal(mia)
        project = win(mia, deal).data["project"]
        reopened = mia.ok("post", url(deal, "reopen"))
        assert reopened["started_at"] is None
        choices = mia.ok("get", url(deal, "start"))
        assert (choices["project_id"], choices["project_name"]) == (project["id"], "New website 2")
        again = win(mia, deal, project_id=project["id"], lead_id=str(mia.user.id))
        assert (again.status_code, again.data["project"]) == (200, project)


@pytest.fixture
def template(ws):
    return ProjectTemplate.objects.create(
        workspace=ws, name="Website", content=starter_content("website", "en"), created_by=ws.owner
    )


@pytest.fixture
def queued(monkeypatch):
    """What the queue holds. A test runs it when it wants to."""
    waiting = []
    monkeypatch.setattr(start_work_task, "delay", lambda *args: waiting.append(args))
    return waiting


@pytest.fixture
def press(django_capture_on_commit_callbacks):
    def press(person, deal, **start):
        with django_capture_on_commit_callbacks(execute=True):
            return win(person, deal, **start)

    return press


class TestFromATemplate:
    def test_the_deal_is_won_when_the_project_is_there(
        self, mia, bakery, cleo, template, make_deal, press, queued, invitations, django_capture_on_commit_callbacks
    ):
        ClientCompany.objects.update(shares_new_work=True)
        deal = make_deal(mia, lines=[DESIGN])
        response = press(mia, deal, template_id=str(template.id), contact_ids=[str(cleo.id)])
        assert response.status_code == 202, response.data
        job_id = response.data["job_id"]
        page = mia.ok("get", url(deal))
        assert (page["state"], page["start_job"]) == ("open", {"id": job_id, "is_mine": True})
        assert mia.ok("get", f"project-templates/jobs/{job_id}/")["state"] == "waiting"
        # Celery sends the arguments as text
        assert all(isinstance(value, (str, dict, list, bool)) for value in queued[0])
        with django_capture_on_commit_callbacks(execute=True):
            start_work_task(*queued[0])
        page = mia.ok("get", url(deal))
        assert (page["state"], page["start_job"], page["project"]["id"]) == ("won", None, job_id)
        assert (page["steps"][0]["done_at"] is not None, page["started_at"] is not None) == (True, True)
        assert mia.ok("get", f"project-templates/jobs/{job_id}/")["project_id"] == job_id
        # The client was linked once, and sees the new work because it shares that
        assert ClientCompanyProject.objects.filter(project_id=job_id).count() == 1
        assert ClientWorkItem.objects.filter(project_id=job_id, company=bakery).exists()
        invitations.assert_called_once_with(str(cleo.id), str(mia.user.id))

    def test_the_deal_waits_while_it_builds(self, admin, mia, template, make_deal, press, queued, clock):
        deal = make_deal(mia)
        press(mia, deal, template_id=str(template.id))
        assert admin.ok("get", url(deal))["start_job"]["is_mine"] is False
        for method, path, data in [
            ("patch", url(deal), {"name": "Other"}),
            ("post", url(deal, "reopen"), {}),
            ("post", url(deal, "steps"), {"text": "Call"}),
            ("post", url(deal, "win"), {"start": None}),
        ]:
            response = admin.call(method, path, data)
            assert (response.status_code, response.data) == (
                409,
                {
                    "code": "starting",
                    "error": "Someone is starting the work on this deal. Try again in a moment.",
                },
            )
        clock("2026-12-15T12:11:00Z")
        assert admin.ok("patch", url(deal), {"name": "Other"})["start_job"] is None

    def test_someone_who_was_waiting_already(self, admin, mia, template, make_deal, press, queued, monkeypatch):
        """They got their turn right after the build was queued."""
        deal, check, asked = make_deal(mia), deal_changes.check_not_starting, []
        press(mia, deal, template_id=str(template.id))
        monkeypatch.setattr(deal_changes, "check_not_starting", lambda id: check(id) if asked else asked.append(id))
        response = admin.call("patch", url(deal), {"name": "Other"})
        assert (response.status_code, response.data["code"]) == (409, "starting")

    def test_pressing_again_gives_the_same_job(self, mia, template, make_deal, press, queued):
        deal = make_deal(mia)
        first, second = (press(mia, deal, template_id=str(template.id)) for _ in range(2))
        assert (second.status_code, second.data, len(queued)) == (202, first.data, 1)

    def test_a_template_that_fails_leaves_the_deal_open(
        self, mia, template, make_deal, press, queued, monkeypatch, django_capture_on_commit_callbacks
    ):
        deal, projects = make_deal(mia), Project.objects.count()
        job_id = press(mia, deal, template_id=str(template.id)).data["job_id"]
        with monkeypatch.context() as patched:
            patched.setattr("plane.utils.project_template_build._make_views", mock.Mock(side_effect=RuntimeError))
            start_work_task(*queued.pop())
        page = mia.ok("get", url(deal))
        assert (page["state"], page["start_job"], Project.objects.count()) == ("open", None, projects)
        assert mia.ok("get", f"project-templates/jobs/{job_id}/")["state"] == "failed"
        press(mia, deal, template_id=str(template.id))
        with django_capture_on_commit_callbacks(execute=True):
            start_work_task(*queued.pop())
        assert mia.ok("get", url(deal))["state"] == "won"

    def test_a_deal_that_changed_in_the_meantime(self, mia, noor, template, make_client, make_deal, press, queued):
        """Someone took it over, or it got another client, before the work began."""
        for change, error in [
            ({"owner": noor.user}, "This deal isn't yours to start anymore."),
            ({"client": make_client("Mill")}, "This deal changed in the meantime. Check it and try again."),
        ]:
            deal = make_deal(mia, name=f"Deal {error[:12]}")
            job_id = press(mia, deal, project_name=f"P {len(error)}", template_id=str(template.id)).data["job_id"]
            Deal.objects.filter(pk=deal["id"]).update(**change)
            start_work_task(*queued.pop())
            job = mia.ok("get", f"project-templates/jobs/{job_id}/")
            assert (job["state"], job["error"]) == ("failed", error)
            assert Deal.objects.get(pk=deal["id"]).stage.kind == "open"

    def test_a_job_runs_once(self, mia, template, make_deal, press, queued, django_capture_on_commit_callbacks):
        deal = make_deal(mia)
        press(mia, deal, template_id=str(template.id))
        with django_capture_on_commit_callbacks(execute=True):
            start_work_task(*queued[0])
            start_work_task(*queued[0])
        assert Project.objects.filter(name="New website").count() == 1

    def test_answers_are_checked_first(self, mia, template, other_ws, make_deal, press, queued):
        """A form that's wrong says so right away, and nothing is queued."""
        deal = make_deal(mia)
        theirs = ProjectTemplate.objects.create(workspace=other_ws, name="Theirs", content=template.content)
        archived = ProjectTemplate.objects.create(
            workspace=template.workspace, name="Old", content=template.content, archived_at="2026-12-01T00:00Z"
        )
        for unusable in (theirs, archived):
            response = press(mia, deal, template_id=str(unusable.id))
            assert (response.data["error"], response.data["field"]) == ("Pick another template.", "template_id")
        assert press(mia, deal, template_id=str(template.id), project_name="").data["field"] == "project_name"
        role = template.content["roles"][0]["id"]
        response = press(mia, deal, template_id=str(template.id), roles={role: str(other_ws.owner_id)})
        assert (response.status_code, response.data["field"]) == (400, "roles")
        assert (queued, mia.ok("get", url(deal))["start_job"]) == ([], None)

    def test_the_work_of_a_won_deal(self, mia, template, make_deal, queued, django_capture_on_commit_callbacks):
        deal = make_deal(mia)
        mia.ok("post", url(deal, "win"), {"start": None})
        with django_capture_on_commit_callbacks(execute=True):
            response = mia.call("post", url(deal, "start"), answers(template_id=str(template.id)))
        assert response.status_code == 202
        with django_capture_on_commit_callbacks(execute=True):
            start_work_task(*queued.pop())
        assert mia.ok("get", url(deal))["project"]["id"] == response.data["job_id"]


@pytest.mark.django_db(transaction=True)
class TestAtTheSameMoment:
    @pytest.fixture
    def pitch(self, ws, bakery):
        return Person(ws.owner).ok("post", "deals/", {"name": "New website", "client_id": str(bakery.id)})

    def test_two_presses_make_one_project(self, ws, pitch, cleo, invitations):
        first, second = while_open(
            *[lambda: win(Person(ws.owner), pitch, contact_ids=[str(cleo.id)]) for _ in range(2)]
        )
        assert (first.status_code, second.status_code, second.data["code"]) == (200, 409, "already_won")
        assert (Project.objects.filter(name="New website").count(), invitations.call_count) == (1, 1)

    def test_a_project_for_two_clients(self, ws, pitch, make_client, make_project):
        """Each of them would see work of the other."""
        admin, free, mill = Person(ws.owner), make_project("FREE"), make_client("Mill")
        other = admin.ok("post", "deals/", {"name": "Shop", "client_id": str(mill.id)})
        first, second = while_open(
            lambda: win(admin, pitch, project_id=str(free.id)),
            lambda: win(Person(ws.owner), other, project_id=str(free.id)),
        )
        assert (first.status_code, second.status_code, second.data["field"]) == (200, 400, "project_id")
        assert ClientCompanyProject.objects.filter(project=free).count() == 1
        assert Deal.objects.get(pk=other["id"]).stage.kind == "open"
