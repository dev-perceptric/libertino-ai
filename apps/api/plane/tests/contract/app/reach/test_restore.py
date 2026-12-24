# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Bringing back what was deleted in the last 30 days, with what belonged to it and what can't go back anymore."""

from datetime import timedelta

import pytest
from django.apps import apps
from django.db import connection
from django.test.utils import CaptureQueriesContext
from django.utils import timezone

from plane.db.models import (
    Booking,
    Budget,
    ClientCompany,
    ClientContact,
    ClientWorkItem,
    Deal,
    Expense,
    FileAsset,
    Issue,
    IssueComment,
    PlanChange,
    Project,
    Proposal,
    RecordActivity,
    Service,
    TimeEntry,
    WorkItemService,
    WorkspaceMember,
)
from plane.tests.contract.app.budget.conftest import Invoices
from plane.tests.factories import UserFactory, WorkspaceMemberFactory
from plane.tests.team import client_for, while_open
from plane.utils.deals import stages_of

pytestmark = [pytest.mark.contract, pytest.mark.django_db]


def row_of(person, record_type, record_id):
    rows = person.ok("get", f"deleted/?type={record_type}")["results"]
    model = apps.get_model("db", "DeletedRecord")
    kept = model.objects.filter(record_type=record_type, record_id=record_id).latest("created_at")
    return next(row for row in rows if row["id"] == str(kept.id))


def bring_back(person, record_type, record_id):
    return person.ok("post", f"deleted/{row_of(person, record_type, record_id)['id']}/restore/")


def refusal(person, record_type, record_id):
    row = row_of(person, record_type, record_id)
    response = person.call("post", f"deleted/{row['id']}/restore/")
    assert response.status_code == 400, response.data
    # It's still there to try again
    assert row_of(person, record_type, record_id)["id"] == row["id"]
    return response.data["error"]


@pytest.fixture
def budget(admin, web, bakery):
    lines = [{"name": "Design", "quantity": "10", "price": "100"}, {"name": "Prints", "billing": "cost", "price": "90"}]
    return admin.make_budget(lines, project_id=str(web.id))


def test_the_list_says_what_and_until_when(admin, ws, riverside, cleo):
    admin.ok("delete", f"clients/{riverside.id}/")
    page = admin.ok("get", "deleted/")
    [row] = page["results"]
    assert page["total"] == 1
    assert set(row) == {
        *("id", "record_type", "record_id", "name", "detail", "deleted_at", "deleted_by", "until", "people")
    }
    assert (row["record_type"], row["name"], row["detail"]) == ("client", "Riverside Coffee", "")
    assert row["deleted_by"] == {"id": str(ws.owner.id), "name": "Tess Hill"}
    assert row["until"] - row["deleted_at"] == timedelta(days=30)
    assert row["people"] == ["Cleo Park"]


def test_a_budget_comes_back_with_its_hours(admin, budget, item, worked, spent, web):
    design, prints = budget["lines"]
    entry = worked(design["id"], 3, admin)
    planned = WorkItemService.objects.create(issue=item, project=web, service_id=design["id"], planned_minutes=60)
    expense = spent(budget, 40, prints["id"], billed=50)
    before = admin.budget(budget)
    admin.ok("delete", f"budgets/{budget['id']}/")
    assert admin.call("get", f"budgets/{budget['id']}/").status_code == 404
    answer = bring_back(admin, "budget", budget["id"])
    assert answer == {"record_type": "budget", "record_id": budget["id"], "left_out": 0}
    after = admin.budget(budget)
    # An expense gives up its markup when it leaves a budget, so somebody sets that again
    assert after["worked_minutes"] == before["worked_minutes"] == 180
    assert [line["name"] for line in after["lines"]] == [line["name"] for line in before["lines"]]
    entry.refresh_from_db(), planned.refresh_from_db(), expense.refresh_from_db()
    assert (str(entry.service_id), str(planned.service_id)) == (design["id"], design["id"])
    assert (str(expense.budget_id), str(expense.service_id), expense.client_id) == (budget["id"], prints["id"], None)


def test_hours_on_another_line_stay_there(admin, budget, item, worked, web):
    line = budget["lines"][0]
    moved, stays = worked(line["id"], 3, admin), worked(line["id"], 1, admin)
    admin.ok("delete", f"budgets/{budget['id']}/")
    other = admin.make_budget([{"name": "New", "price": "100"}], name="Next", project_id=str(web.id))
    TimeEntry.objects.filter(pk=moved.id).update(service_id=other["lines"][0]["id"])
    bring_back(admin, "budget", budget["id"])
    moved.refresh_from_db(), stays.refresh_from_db()
    assert (str(moved.service_id), str(stays.service_id)) == (other["lines"][0]["id"], line["id"])


def test_hours_for_another_client_stay_free(admin, budget, item, worked, web, make_client):
    line = budget["lines"][0]
    entry = worked(line["id"], 3, admin)
    admin.ok("delete", f"budgets/{budget['id']}/")
    lumen = make_client("Lumen", web)
    ClientWorkItem.objects.create(issue=item, project=web, company=lumen, is_shared=False)
    assert bring_back(admin, "budget", budget["id"])["left_out"] == 1
    entry.refresh_from_db()
    assert entry.service_id is None


def test_an_expense_that_cant_go_back_is_counted(admin, budget, spent, make_client):
    expense, line = spent(budget, 40, billed=50), budget["lines"][1]
    Expense.objects.filter(pk=expense.id).update(service_id=line["id"])
    admin.ok("delete", f"budgets/{budget['id']}/")
    Expense.objects.filter(pk=expense.id).update(client=make_client("Lumen"))
    assert bring_back(admin, "budget", budget["id"])["left_out"] == 1
    expense.refresh_from_db()
    assert expense.budget_id is None


def test_a_retainer_gets_its_months(admin, bakery, web):
    plan = admin.make_retainer(project_id=str(web.id))
    before = [(row["starts_on"], row["state"]) for row in admin.budget(plan)["periods"]]
    admin.ok("delete", f"budgets/{plan['id']}/")
    bring_back(admin, "budget", plan["id"])
    assert [(row["starts_on"], row["state"]) for row in admin.budget(plan)["periods"]] == before


def test_a_budget_whose_project_is_gone(admin, budget, web):
    admin.ok("delete", f"budgets/{budget['id']}/")
    Project.objects.filter(pk=web.id).update(deleted_at=timezone.now())
    bring_back(admin, "budget", budget["id"])
    assert Budget.objects.get(pk=budget["id"]).project_id is None


def test_a_client_with_a_taken_name(admin, riverside, make_client):
    admin.ok("delete", f"clients/{riverside.id}/")
    make_client("riverside coffee")
    text = refusal(admin, "client", riverside.id)
    assert text == "There's another client called riverside coffee now. Rename that one first."
    assert not ClientCompany.objects.filter(pk=riverside.id).exists()


def test_a_client_brings_its_people_and_projects(admin, ws, web, make_client, make_contact):
    lumen = make_client("Lumen", web)
    dana = make_contact(lumen, "Dana Lee", UserFactory(first_name="Dana", last_name="Lee"))
    issue = Issue.objects.create(name="Homepage", project=web, workspace=ws)
    ClientWorkItem.objects.create(issue=issue, project=web, company=lumen)
    comment = IssueComment.objects.create(
        issue=issue, project=web, workspace=ws, comment_html="<p>Hi</p>", access="EXTERNAL", actor=ws.owner
    )
    portal = client_for(dana.user)
    assert portal.get("/api/portal/northside/").status_code == 200
    admin.ok("delete", f"clients/{lumen.id}/")
    assert portal.get("/api/portal/northside/").status_code != 200
    assert bring_back(admin, "client", lumen.id)["left_out"] == 0
    assert portal.get("/api/portal/northside/").status_code == 200
    assert [row.project_id for row in lumen.company_projects.all()] == [web.id]
    assert [row.issue_id for row in lumen.client_items.all()] == [issue.id]
    comment.refresh_from_db()
    # Who knows what was written there in the meantime
    assert comment.access == "INTERNAL"


def test_someone_who_was_forgotten_isnt_in_the_list(admin, riverside, cleo, make_client, make_contact):
    lumen = make_client("Lumen")
    again = make_contact(lumen, "Cleo Park", email=cleo.email)
    admin.ok("delete", f"contacts/{cleo.id}/")
    admin.ok("post", f"contacts/{again.id}/remove/", {"email": cleo.email})
    assert admin.ok("get", "deleted/") == {"results": [], "total": 0}


def test_someone_who_joined_the_team(admin, ws, riverside, cleo):
    admin.ok("delete", f"contacts/{cleo.id}/")
    member = UserFactory(email=cleo.email.upper())
    WorkspaceMemberFactory(workspace=ws, member=member, role=15)
    assert "already in your workspace" in refusal(admin, "client_contact", cleo.id)
    WorkspaceMember.objects.filter(member=member).update(is_active=False)
    bring_back(admin, "client_contact", cleo.id)
    assert ClientContact.objects.filter(pk=cleo.id).exists()


def test_people_of_a_client_who_joined_the_team_stay_out(admin, ws, riverside, cleo, make_contact):
    make_contact(riverside, "Ada Lind")
    admin.ok("delete", f"clients/{riverside.id}/")
    WorkspaceMemberFactory(workspace=ws, member=UserFactory(email=cleo.email), role=15)
    assert row_of(admin, "client", riverside.id)["people"] == []
    assert bring_back(admin, "client", riverside.id)["left_out"] == 1
    assert [row.name for row in riverside.contacts.all()] == ["Ada Lind"]


def test_a_contact_whose_address_is_taken(admin, riverside, cleo, make_contact):
    admin.ok("delete", f"contacts/{cleo.id}/")
    make_contact(riverside, "Cleo Park", email=cleo.email)
    assert refusal(admin, "client_contact", cleo.id) == f"{cleo.email} is a contact at Riverside Coffee already."


def test_first_the_client(admin, riverside, cleo, deal, mia):
    admin.ok("delete", f"contacts/{cleo.id}/")
    admin.ok("delete", f"deals/{deal.id}/")
    admin.ok("delete", f"clients/{riverside.id}/")
    for record_type, record_id in (("client_contact", cleo.id), ("deal", deal.id)):
        assert refusal(admin, record_type, record_id) == "Restore the client Riverside Coffee first."
    for record_type, record_id in (("client", riverside.id), ("client_contact", cleo.id), ("deal", deal.id)):
        bring_back(admin, record_type, record_id)
    assert Deal.objects.get(pk=deal.id).budget.services.count() == 2


def test_a_deal_whose_contact_is_gone(admin, riverside, deal, cleo):
    Deal.objects.filter(pk=deal.id).update(main_contact=cleo)
    admin.ok("delete", f"deals/{deal.id}/")
    admin.ok("delete", f"contacts/{cleo.id}/")
    bring_back(admin, "deal", deal.id)
    assert Deal.objects.get(pk=deal.id).main_contact_id is None


def test_a_draft_after_a_newer_one(admin, deal, version_of):
    first = version_of(deal)
    admin.ok("delete", f"proposals/{first.id}/")
    second = version_of(deal)
    assert refusal(admin, "proposal", first.id) == "There's a newer draft of this proposal."
    Proposal.objects.filter(pk=second.id).update(state="sent", sent_at=timezone.now())
    bring_back(admin, "proposal", first.id)
    first.refresh_from_db()
    assert (first.version, first.deleted_at) == (2, None)


def test_a_draft_of_a_closed_deal(admin, ws, deal, version_of):
    draft = version_of(deal)
    admin.ok("delete", f"proposals/{draft.id}/")
    lost = next(stage for stage in stages_of(ws) if stage.kind == "lost")
    Deal.objects.filter(pk=deal.id).update(stage=lost)
    assert "Reopen it first" in refusal(admin, "proposal", draft.id)


def test_an_expense_and_its_receipt(admin, everything):
    receipt = FileAsset.objects.create(
        workspace=everything.workspace, attributes={"name": "r.pdf"}, asset="x/r.pdf", size=1, is_uploaded=True
    )
    Expense.objects.filter(pk=everything.expense.id).update(receipt=receipt)
    path = f"expenses/{everything.expense.id}/"
    before = admin.ok("get", path)
    admin.ok("delete", path)
    bring_back(admin, "expense", everything.expense.id)
    assert admin.ok("get", path) == before
    receipt.refresh_from_db()
    assert (receipt.is_deleted, receipt.deleted_at) == (False, None)


def test_an_expense_of_a_finished_budget(admin, everything):
    admin.ok("delete", f"expenses/{everything.expense.id}/")
    Budget.objects.filter(pk=everything.budget.id).update(state="finished")
    assert "finished" in refusal(admin, "expense", everything.expense.id)


def test_an_expense_of_a_line_that_is_gone(admin, everything):
    admin.ok("delete", f"expenses/{everything.expense.id}/")
    Service.objects.filter(pk=everything.line.id).update(deleted_at=timezone.now())
    bring_back(admin, "expense", everything.expense.id)
    everything.expense.refresh_from_db()
    assert (everything.expense.service_id, everything.expense.budget_id) == (None, everything.budget.id)


def test_a_booking(admin, everything):
    booking = everything.booking
    path = f"bookings/{booking.id}/"
    admin.ok("delete", f"{path}?version={booking.stamp}")
    row = row_of(admin, "booking", booking.id)
    assert (row["name"], row["detail"]) == ("Mia Diaz", "Shop")
    answer = bring_back(admin, "booking", booking.id)
    assert answer == {"record_type": "booking", "record_id": str(booking.id), "left_out": 0}
    back = Booking.objects.get(pk=booking.id)
    assert (back.first_day, back.note, back.stamp != booking.stamp) == (booking.first_day, booking.note, True)
    verbs = RecordActivity.objects.filter(record_id=booking.id).order_by("created_at").values_list("verb", flat=True)
    assert list(verbs) == ["deleted", "restored"]


def test_a_booking_in_a_closed_project(admin, everything):
    admin.ok("delete", f"bookings/{everything.booking.id}/?version={everything.booking.stamp}")
    Project.objects.filter(pk=everything.shop.id).update(archived_at=timezone.now())
    assert "closed" in refusal(admin, "booking", everything.booking.id)


def test_a_booking_that_was_undone_isnt_deleted(admin, ws, everything):
    day = everything.booking.first_day + timedelta(days=30)
    body = {"project_id": str(everything.shop.id), "user_ids": [str(ws.owner.id)], "first_day": day, "last_day": day}
    if day.weekday() > 4:
        body["first_day"] = body["last_day"] = day + timedelta(days=2)
    admin.ok("post", "bookings/", body)
    admin.ok("post", "plan/undo/", {"change_id": str(PlanChange.objects.latest("created_at").id)})
    assert admin.ok("get", "deleted/?type=booking")["results"] == []


def test_undo_takes_it_off_the_list(admin, everything):
    admin.ok("delete", f"bookings/{everything.booking.id}/?version={everything.booking.stamp}")
    row = row_of(admin, "booking", everything.booking.id)
    admin.ok("post", "plan/undo/", {"change_id": str(PlanChange.objects.latest("created_at").id)})
    assert admin.ok("get", "deleted/")["results"] == []
    assert admin.call("post", f"deleted/{row['id']}/restore/").status_code == 404


def test_a_booking_of_someone_who_left_the_project(admin, everything):
    admin.ok("delete", f"bookings/{everything.booking.id}/?version={everything.booking.stamp}")
    everything.shop.project_projectmember.filter(member=everything.person).update(is_active=False)
    assert refusal(admin, "booking", everything.booking.id) == ("Mia Diaz isn't on Shop anymore. Add them there first.")


def test_after_30_days(admin, riverside, everything):
    admin.ok("delete", f"clients/{riverside.id}/")
    admin.ok("delete", f"bookings/{everything.booking.id}/?version={everything.booking.stamp}")
    rows = [row_of(admin, "client", riverside.id), row_of(admin, "booking", everything.booking.id)]
    long_ago = timezone.now() - timedelta(days=30, minutes=1)
    ClientCompany.all_objects.filter(pk=riverside.id).update(deleted_at=long_ago)
    apps.get_model("db", "DeletedRecord").objects.update(created_at=long_ago)
    Booking.all_objects.filter(pk=everything.booking.id).update(deleted_at=long_ago)
    assert admin.ok("get", "deleted/") == {"results": [], "total": 0}
    for row in rows:
        assert admin.call("post", f"deleted/{row['id']}/restore/").status_code == 404


def test_a_restore_is_an_event(admin, told, riverside):
    admin.ok("delete", f"clients/{riverside.id}/")
    [event] = [row for row in told(lambda: bring_back(admin, "client", riverside.id)) if row["event"] == "client"]
    assert (event["action"], event["event_data"]["name"]) == ("restored", "Riverside Coffee")
    assert event["activity"]["changes"] == []


def test_pages_of_the_list(admin, make_client):
    for number in range(5):
        admin.ok("delete", f"clients/{make_client(f'Client {number}').id}/")
    page = admin.ok("get", "deleted/?limit=2&offset=1")
    assert ([row["name"] for row in page["results"]], page["total"]) == (["Client 3", "Client 2"], 5)
    assert admin.call("get", "deleted/?limit=0").status_code == 400
    assert admin.call("get", "deleted/?type=invoice").status_code == 400


def test_the_list_costs_the_same_for_many(admin, ws, make_client, everything):
    def count():
        with CaptureQueriesContext(connection) as queries:
            admin.ok("get", "deleted/")
        return len(queries)

    admin.ok("delete", f"clients/{make_client('One').id}/")
    first = count()
    for number in range(6):
        admin.ok("delete", f"clients/{make_client(f'Client {number}').id}/")
    assert count() == first


@pytest.mark.django_db(transaction=True)
def test_two_at_once(admin, item, worked, web, bakery):
    budget = admin.make_budget([{"name": "Design", "price": "100"}], project_id=str(web.id))
    entry = worked(budget["lines"][0]["id"], 3, admin)
    admin.ok("delete", f"budgets/{budget['id']}/")
    path = f"deleted/{row_of(admin, 'budget', budget['id'])['id']}/restore/"
    other = type(admin)(admin.user)
    first, second = while_open(lambda: admin.call("post", path), lambda: other.call("post", path))
    assert (first.status_code, second.status_code) == (200, 409)
    entry.refresh_from_db()
    assert str(entry.service_id) == budget["lines"][0]["id"]
    assert RecordActivity.objects.filter(record_id=budget["id"], verb="restored").count() == 1


def test_an_invoiced_expense_never_got_away(admin, everything):
    Invoices().expense(everything.expense.id)
    assert admin.call("delete", f"expenses/{everything.expense.id}/").status_code == 400
    assert admin.ok("get", "deleted/")["results"] == []
