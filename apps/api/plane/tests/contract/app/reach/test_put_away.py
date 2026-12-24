# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""What a delete takes along, and that all of it comes back the way it was."""

import importlib
from datetime import timedelta
from unittest import mock

import pytest
from django.apps import apps
from django.db import transaction
from django.db.models import RestrictedError
from django.utils import timezone
from freezegun import freeze_time

from plane.bgtasks.deletion_task import hard_delete, soft_delete_related_objects
from plane.db.models import (
    Budget,
    BudgetSection,
    ClientCompany,
    ClientCompanyProject,
    ClientContact,
    ClientWorkItem,
    Deal,
    DealStep,
    Expense,
    FileAsset,
    Issue,
    Proposal,
    RecordActivity,
    Service,
    TeamNote,
    WorkItemService,
)
from plane.tests.contract.app.deal.conftest import LinkReader
from plane.tests.deals import FIXED, HOURS, add_lines
from plane.tests.team import client_for
from plane.utils.clients import clients_for, contacts_for
from plane.utils.deals import deals_for
from plane.utils.money import Money

pytestmark = [pytest.mark.contract, pytest.mark.django_db]

# These say when something happened, and don't count as what a record is
MOMENTS = {"updated_at", "updated_by_id"}
LEFT_ALONE = {"DeletedRecord", "RecordActivity"}


@pytest.fixture
def bin():
    return importlib.import_module("plane.utils.deleted")


@pytest.fixture
def full_deal(everything):
    """A deal with something in every table that hangs under it."""
    deal, budget = everything.deal, everything.deal.budget
    add_lines(budget, [{**FIXED, "section": "Later"}, {**HOURS, "section": "Later"}])
    DealStep.objects.create(deal=deal, text="Call Ann")
    TeamNote.objects.create(workspace=deal.workspace, client=deal.client, deal=deal, text="Likes blue")
    return deal


def live() -> dict:
    """Every live row of every table, without the moments."""
    return {
        (model.__name__, row["id"]): {name: value for name, value in row.items() if name not in MOMENTS}
        for model in apps.get_app_config("db").get_models()
        if hasattr(model, "all_objects") and model.__name__ not in LEFT_ALONE
        for row in model.all_objects.filter(deleted_at__isnull=True).values()
    }


def dangling() -> list:
    """Live rows that point to something that was deleted."""
    found = []
    for model in apps.get_app_config("db").get_models():
        if not hasattr(model, "all_objects"):
            continue
        for field in model._meta.concrete_fields:
            if field.is_relation and hasattr(field.related_model, "all_objects"):
                rows = model.all_objects.filter(**{"deleted_at": None, f"{field.name}__deleted_at__isnull": False})
                found += [(model.__name__, field.name)] * rows.count()
    return found


def deleted_record(record):
    model = apps.get_model("db", "DeletedRecord")
    return model.objects.get(record_id=record.id)


def there_and_back(bin, record, by):
    with transaction.atomic():
        kept = bin.put_away(record, by=by)
    between = live()
    with transaction.atomic():
        bin.bring_back(kept)
    return between


def test_all_of_a_deal_goes_and_comes_back(bin, everything, full_deal):
    before = live()
    between = there_and_back(bin, full_deal, everything.owner)
    gone = {name for name, _ in set(before) - set(between)}
    assert gone >= {"Deal", "Budget", "Service", "BudgetSection", "DealStep", "TeamNote", "Proposal"}
    assert live() == before


def test_nothing_points_to_what_is_gone(bin, everything, full_deal):
    for record in (full_deal, everything.budget, everything.contact):
        with transaction.atomic():
            bin.put_away(record, by=everything.owner)
        assert dangling() == []


def test_it_all_goes_in_one_moment(bin, everything, full_deal):
    with transaction.atomic():
        kept = bin.put_away(full_deal, by=everything.owner)
    deal = Deal.all_objects.get(pk=full_deal.id)
    for model, field in ((Budget, "deal"), (Service, "budget__deal"), (Proposal, "deal"), (DealStep, "deal")):
        assert set(model.all_objects.filter(**{field: deal}).values_list("deleted_at", flat=True)) == {deal.deleted_at}
    assert (kept.record_type, kept.record_id, kept.created_by_id) == ("deal", deal.id, everything.owner.id)


def test_a_line_that_went_before_stays_gone(bin, everything, full_deal):
    line = full_deal.budget.services.first()
    Service.objects.filter(pk=line.id).update(deleted_at=timezone.now() - timedelta(days=1))
    there_and_back(bin, full_deal, everything.owner)
    assert Service.all_objects.get(pk=line.id).deleted_at is not None
    assert BudgetSection.objects.get(budget=full_deal.budget).services.count() == 2


def test_a_link_from_elsewhere_is_let_go_and_put_back(bin, everything):
    before = live()
    between = there_and_back(bin, everything.contact, everything.owner)
    assert between["Deal", everything.deal.id]["main_contact_id"] is None
    assert live() == before


def test_a_link_that_goes_elsewhere_since_stays_there(bin, everything):
    other = ClientContact.objects.create(company=everything.client, name="Bo", email="bo@bakery.test")
    with transaction.atomic():
        kept = bin.put_away(everything.contact, by=everything.owner)
    Deal.objects.filter(pk=everything.deal.id).update(main_contact=other)
    with transaction.atomic():
        bin.bring_back(kept)
    assert Deal.objects.get(pk=everything.deal.id).main_contact_id == other.id


def test_what_got_another_place_since_stays_there(bin, ws, everything, make_client):
    """A work item is for one client at a time, and its project can be gone."""
    client, other = make_client("Lumen"), make_client("Riverside")
    items = [Issue.objects.create(name=name, project=everything.shop, workspace=ws) for name in ("One", "Two")]
    for issue in items:
        ClientWorkItem.objects.create(issue=issue, project=everything.shop, company=client)
    for project in (everything.shop, everything.hidden):
        ClientCompanyProject.objects.create(company=client, project=project)
    with transaction.atomic():
        kept = bin.put_away(client, by=ws.owner)
    ClientWorkItem.objects.create(issue=items[0], project=everything.shop, company=other)
    type(everything.hidden).objects.filter(pk=everything.hidden.id).update(deleted_at=timezone.now())
    with transaction.atomic():
        bin.bring_back(kept)
    assert [row.issue_id for row in client.client_items.all()] == [items[1].id]
    assert [row.project_id for row in client.company_projects.all()] == [everything.shop.id]


def test_a_mistake_takes_nothing(bin, everything, full_deal):
    before = live()
    with pytest.raises(RuntimeError), transaction.atomic():
        bin.put_away(full_deal, by=everything.owner)
        raise RuntimeError
    assert live() == before
    assert not apps.get_model("db", "DeletedRecord").objects.exists()


def test_nothing_is_left_to_a_task(bin, everything, full_deal, monkeypatch):
    task = mock.Mock()
    monkeypatch.setattr(soft_delete_related_objects, "delay", task)
    there_and_back(bin, full_deal, everything.owner)
    task.assert_not_called()


def test_a_sent_invoice_holds_its_client(bin, everything):
    before = live()
    with pytest.raises(RestrictedError), transaction.atomic():
        bin.put_away(everything.client, by=everything.owner)
    assert live() == before


def test_the_cleanup_takes_it_for_good(bin, everything, full_deal):
    with transaction.atomic():
        kept = bin.put_away(full_deal, by=everything.owner)
    with freeze_time(timezone.now() + timedelta(days=61)):
        hard_delete()
    assert not Deal.all_objects.filter(pk=full_deal.id).exists()
    assert not type(kept).all_objects.filter(pk=kept.pk).exists()


# The deletes of the app


def delete(admin, path):
    response = admin.call("delete", path)
    assert (response.status_code, response.data) == (204, None), response.data


def test_every_delete_writes_down_one_record(admin, ws, everything, make_client, version_of):
    lead = make_client("Lumen")
    draft = version_of(everything.deal, version=2)
    for path, record in (
        (f"expenses/{everything.expense.id}/", everything.expense),
        (f"contacts/{everything.contact.id}/", everything.contact),
        (f"clients/{lead.id}/", lead),
        (f"proposals/{draft.id}/", draft),
    ):
        delete(admin, path)
        kept = deleted_record(record)
        assert (kept.workspace_id, kept.record_type, kept.created_by_id) == (ws.id, record.RECORD_TYPE, ws.owner.id)
        assert RecordActivity.objects.filter(record_id=record.id, verb="deleted").count() == 1
    Proposal.objects.filter(deal=everything.deal).update(sent_at=None)
    delete(admin, f"deals/{everything.deal.id}/")
    model = apps.get_model("db", "DeletedRecord")
    assert model.objects.filter(record_type="deal").count() == 1
    assert not model.objects.filter(record_type="budget").exists()


def test_what_keeps_a_client_still_does(admin, everything):
    response = admin.call("delete", f"clients/{everything.client.id}/")
    assert response.status_code == 400
    assert {"budgets", "deals", "invoices"} <= set(response.data["blocked_by"])
    assert ClientCompany.objects.filter(pk=everything.client.id).exists()


def test_the_portal_closes_in_the_same_moment(admin, make_client, make_contact, cleo, riverside):
    portal = client_for(cleo.user)
    assert portal.get("/api/portal/northside/").status_code == 200
    delete(admin, f"clients/{riverside.id}/")
    assert portal.get("/api/portal/northside/").status_code in (403, 404)
    assert (
        ClientContact.all_objects.get(pk=cleo.id).deleted_at
        == ClientCompany.all_objects.get(pk=riverside.id).deleted_at
    )


def test_the_hours_of_a_budget_are_free_and_written_down(admin, bakery, item, worked, spent, web):
    budget = admin.make_budget([{"name": "Design", "quantity": "10", "price": "100"}], project_id=str(web.id))
    [line] = budget["lines"]
    entry = worked(line["id"], 3, admin)
    planned = WorkItemService.objects.create(issue=item, project=web, service_id=line["id"], planned_minutes=60)
    expense = spent(budget, 40, line["id"], billed=50)
    delete(admin, f"budgets/{budget['id']}/")
    entry.refresh_from_db(), planned.refresh_from_db(), expense.refresh_from_db()
    assert (entry.service_id, planned.service_id, planned.deleted_at) == (None, None, None)
    assert (expense.budget_id, expense.service_id, expense.client_id) == (None, None, bakery.id)
    kept = deleted_record(Budget.all_objects.get(pk=budget["id"]))
    links = {(link["model"], link["field"]): link for link in kept.links}
    assert links["timeentry", "service"] == {
        **{"model": "timeentry", "field": "service", "value": line["id"], "ids": [str(entry.id)]}
    }
    assert links["workitemservice", "service"]["ids"] == [str(planned.id)]
    assert links["expense", "service"]["ids"] == links["expense", "budget"]["ids"] == [str(expense.id)]


def test_a_deleted_receipt_doesnt_open(admin, everything):
    receipt = FileAsset.objects.create(
        workspace=everything.workspace, attributes={"name": "r.pdf"}, asset="x/r.pdf", size=1, is_uploaded=True
    )
    Expense.objects.filter(pk=everything.expense.id).update(receipt=receipt)
    delete(admin, f"expenses/{everything.expense.id}/")
    assert admin.call("get", f"expenses/{everything.expense.id}/receipt/").status_code == 404
    receipt.refresh_from_db()
    assert (receipt.is_deleted, receipt.deleted_at is None) == (True, False)


def test_a_link_to_a_deleted_deal_opens_nothing(admin, everything, calm):
    assert LinkReader(everything.proposal.link_token).call("get").status_code == 200
    Proposal.objects.filter(deal=everything.deal).update(sent_at=None)
    delete(admin, f"deals/{everything.deal.id}/")
    assert LinkReader(everything.proposal.link_token).call("get").status_code == 404


def test_nobody_finds_them(admin, ws, everything, mia):
    Proposal.objects.filter(deal=everything.deal).update(sent_at=None)
    for path in ("deals", "contacts"):
        delete(admin, f"{path}/{getattr(everything, path[:-1]).id}/")
    for user in (ws.owner, mia.user):
        assert not deals_for(user, ws.slug).filter(pk=everything.deal.id).exists()
        assert not Money(user, ws.slug).budgets().filter(pk=everything.deal.budget_id).exists()
        assert not contacts_for(user, ws.slug).filter(pk=everything.contact.id).exists()
        assert clients_for(user, ws.slug).filter(pk=everything.client.id).exists()


def test_a_deleted_client_is_an_event_without_its_name(admin, told, riverside):
    [event] = [row for row in told(lambda: admin.ok("delete", f"clients/{riverside.id}/")) if row["event"] == "client"]
    assert event["action"] == "deleted"
    assert event["event_data"] == {"id": str(riverside.id)}


def test_southside_keeps_its_own(bin, admin, everything, elsewhere):
    response = admin.call("delete", f"deals/{elsewhere.deal.id}/")
    assert response.status_code == 404
    assert Deal.objects.filter(pk=elsewhere.deal.id).exists()
