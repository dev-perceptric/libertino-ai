# Throwaway: checks of the reviewer. Not committed.
from datetime import timedelta

import pytest
from django.core import mail
from rest_framework.test import APIClient

from plane.bgtasks.deletion_task import soft_delete_related_objects
from plane.db.models import BudgetSection, Proposal, Service
from plane.tests.contract.app.deal.test_proposal_answers import ask, code_in, said, signed_in  # noqa: F401
from plane.tests.contract.app.deal.test_proposals import url
from plane.tests.contract.app.deal.test_proposal_told import by_address

pytestmark = [pytest.mark.contract, pytest.mark.django_db, pytest.mark.usefixtures("pdf", "eager", "calm")]


def test_recorded_yes_by_someone_it_wasnt_sent_to(admin, mia, deal, sent, cleo, ben, django_capture_on_commit_callbacks):
    proposal = sent(deal, [cleo])
    mail.outbox.clear()
    with django_capture_on_commit_callbacks(execute=True):
        answer = admin.call(
            "post", url(proposal, "record-yes"), {"contact_id": str(ben.id), "note": "Phone", "tells_client": True}
        )
    assert answer.status_code == 200, answer.data
    print("TOLD", {k: v.subject for k, v in by_address().items()})
    assert ben.email in by_address()


def test_added_again_after_being_removed(mia, deal, riverside, sent, cleo, make_contact, link, django_capture_on_commit_callbacks):
    proposal = sent(deal, [cleo])
    cleo.delete()
    soft_delete_related_objects("db", "clientcontact", cleo.pk)
    again = make_contact(riverside, "Cleo Park")
    with django_capture_on_commit_callbacks(execute=True):
        answer = mia.call("post", url(proposal, "recipients"), {"contact_id": str(again.id)})
    assert answer.status_code == 200, answer.data
    answer = link(proposal).call("post", "code/", {"email": again.email})
    print("CODE", answer.status_code, answer.data)
    assert answer.status_code == 204


@pytest.mark.parametrize("kind", ["declined", "changes"])
def test_who_reads_you_declined(deal, sent, cleo, ada, link, kind, django_capture_on_commit_callbacks):
    proposal = sent(deal, [cleo, ada])
    mail.outbox.clear()
    with django_capture_on_commit_callbacks(execute=True):
        assert link(proposal, cleo.user).call("post", "answer/", said(kind)).status_code == 200
    message = by_address()[ada.email]
    print("ADA", message.subject, "|", "Cleo" in message.body, "| files", len(message.attachments))
    assert not message.subject.startswith("You ")


def test_changed_and_the_same_total(mia, deal, sent, cleo):
    proposal = sent(deal, [cleo])
    Service.objects.filter(name="Homepage").update(name="Home page")
    data = mia.ok("get", url(proposal))
    print("CHANGED", data["has_changed"], data["total"], data["deal_total"])
    assert not (data["has_changed"] and data["total"] == data["deal_total"])


def test_portal_list_for_who_only_reads(deal, sent, cleo, ben, ada, clock, ws):
    from plane.db.models import ClientContact

    proposal = sent(deal, [cleo])
    for who in (cleo, ada):
        client = APIClient()
        client.force_authenticate(user=who.user)
        rows = client.get("/api/portal/northside/proposals/?state=sent").data["results"]
        print(who.name, [(row["state"], row["can_answer"]) for row in rows])
    clock(f"{proposal.valid_until + timedelta(days=2)}T10:00:00+00:00")
    client = APIClient()
    client.force_authenticate(user=cleo.user)
    rows = client.get("/api/portal/northside/proposals/?state=sent").data["results"]
    print("ended", [(row["state"], row["can_answer"]) for row in rows])


def test_reopened_and_sent_again(mia, admin, deal, sent, cleo, link, django_capture_on_commit_callbacks):
    first = sent(deal, [cleo])
    with django_capture_on_commit_callbacks(execute=True):
        assert link(first, cleo.user).call("post", "answer/", said()).status_code == 200
    mia.ok("post", f"deals/{deal.id}/reopen/")
    Service.objects.filter(name="Homepage").update(price="7000")
    deal.refresh_from_db()
    second = sent(deal, [cleo])
    first.refresh_from_db()
    assert (first.state, second.state, second.version) == ("accepted", "sent", 2)
    assert link(first).call("get").data["state"] == "accepted"
    with django_capture_on_commit_callbacks(execute=True):
        answer = link(second, cleo.user).call("post", "answer/", said(version=2))
    assert answer.status_code == 200, answer.data
    deal.refresh_from_db()
    assert deal.stage.kind == "won"
    assert Service.objects.get(name="Homepage").price == 7000


def test_sections_and_lines_come_back(mia, deal, sent, cleo, link, django_capture_on_commit_callbacks):
    line = Service.objects.get(name="Homepage")
    section = BudgetSection.objects.create(budget=deal.budget, name="Build", sort_order=1)
    Service.objects.filter(pk=line.pk).update(section=section)
    proposal = sent(deal, [cleo])
    page = mia.ok("get", f"budgets/{deal.budget_id}/")
    current = Service.objects.get(pk=line.pk)
    answer = mia.call("delete", f"budgets/{deal.budget_id}/lines/{line.pk}/", {"version": current.version})
    print("DEL", answer.status_code, answer.data)
    answer = mia.call("delete", f"budgets/{deal.budget_id}/sections/{section.pk}/")
    print("DELS", answer.status_code)
    mia.ok("post", f"budgets/{deal.budget_id}/lines/", {"lines": [{"name": "Extra", "billing": "fixed", "unit": "piece", "quantity": "1", "price": "50"}]})
    with django_capture_on_commit_callbacks(execute=True):
        answer = link(proposal, cleo.user).call("post", "answer/", said())
    assert answer.status_code == 200, answer.data
    rows = {(row.name, row.section and row.section.name, row.price) for row in Service.objects.filter(budget=deal.budget_id)}
    print(rows)
    assert len(rows) == 2 and ("Homepage", "Build", 6000) in rows
