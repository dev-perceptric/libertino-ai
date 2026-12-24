# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Proposals in the client portal: who sees which, and what they can do there."""

from datetime import timedelta

import pytest
from django.core import mail
from django.db import connection
from django.test.utils import CaptureQueriesContext
from django.utils import timezone

from plane.db.models import ClientContact, Proposal, ProposalAnswer, Service
from plane.tests.contract.app.budget.test_portal_budget import Client
from plane.tests.contract.app.deal.test_proposal_answers import PAGE, said
from plane.tests.contract.app.deal.test_proposals import url
from plane.tests.deals import FIXED, offer
from plane.utils.modules import turn_off, turn_on

pytestmark = [pytest.mark.contract, pytest.mark.django_db, pytest.mark.usefixtures("pdf", "eager", "calm")]

ROW = {
    *("id", "title", "number", "version", "client_name", "state", "total", "currency", "per", "sent_at"),
    *("valid_until", "can_answer", "answered_at", "owner_name"),
}


@pytest.fixture(autouse=True)
def _portal_on(ws):
    turn_on(ws, "clients")


@pytest.fixture
def proposal(sent, deal, cleo, ben):
    type(ben).objects.filter(pk=ben.pk).update(can_approve=True)
    found = sent(deal, [cleo, ben])
    type(ben).objects.filter(pk=ben.pk).update(can_approve=False)
    mail.outbox.clear()
    return found


@pytest.fixture
def portal():
    return lambda contact: Client(contact.user)


def every_call(client, proposal):
    base = f"proposals/{proposal.id}/"
    calls = [("get", base, None), ("get", f"{base}pdf/", None), ("post", f"{base}opened/", None)]
    calls += [("post", f"{base}ask-again/", None), ("post", f"{base}answer/", said())]
    return [client.call(*call).status_code for call in calls]


def rows(client):
    answer = client.ok("get", "proposals/")
    assert answer["total"] == len(answer["results"])
    return [row["id"] for row in answer["results"]]


class TestWho:
    def test_two_clients(self, portal, proposal, cleo, dana):
        assert rows(portal(dana)) == []
        assert every_call(portal(dana), proposal) == [404] * 5
        assert not ProposalAnswer.objects.exists()
        assert rows(portal(cleo)) == [str(proposal.id)]
        # It hasn't ended, so there's nothing to ask for
        assert every_call(portal(cleo), proposal) == [200, 200, 204, 400, 200]

    def test_who_sees_it(self, portal, proposal, riverside, cleo, ben, ada, make_contact):
        from plane.tests.factories import UserFactory

        finn = make_contact(riverside, "Finn Oak", UserFactory(first_name="Finn"))
        for contact, why_not in ((cleo, ""), (ben, "cannot_approve"), (ada, "not_sent_to_you")):
            page = portal(contact).ok("get", f"proposals/{proposal.id}/")
            assert set(page) == PAGE
            assert page["you"] == {"name": contact.name, "can_answer": not why_not, "why_not": why_not}
            [row] = portal(contact).ok("get", "proposals/")["results"]
            assert set(row) == ROW and row["can_answer"] is (not why_not)
        assert rows(portal(finn)) == [] and every_call(portal(finn), proposal) == [404] * 5
        for contact in (ben, ada):
            answer = portal(contact).call("post", f"proposals/{proposal.id}/answer/", said())
            assert answer.status_code == 403
        assert not ProposalAnswer.objects.exists()

    def test_two_clients_one_person(self, portal, mia, proposal, sent, riverside, lumen, dana, make_contact):
        """Dana pays the invoices of Lumen, and only reads along at Riverside."""
        make_contact(riverside, "Dana Lee", dana.user, email="dana@riverside.test")
        theirs = sent(offer(FIXED, client=lumen, owner=mia.user), [dana])
        assert rows(portal(dana)) == [str(theirs.id)]
        assert every_call(portal(dana), proposal) == [404] * 5

    def test_another_workspace(self, portal, proposal, cleo, other_ws):
        client = Client(cleo.user)
        client.base = client.base.replace("northside", "southside")
        assert every_call(client, proposal) == [404] * 5

    def test_the_next_version_went_to_someone_else(self, portal, sent, deal, proposal, cleo, ada, ben):
        second = sent(deal, [ada])
        assert rows(portal(cleo)) == []
        # Someone who has the first one isn't told about the second, except by its link
        assert every_call(portal(cleo), proposal) == [404] * 5
        assert rows(portal(ada)) == [str(second.id)]
        page = portal(ada).ok("get", f"proposals/{proposal.id}/")
        assert (page["id"], page["is_newer_than_link"]) == (str(second.id), True)

    def test_whoever_left_sees_nothing(self, portal, proposal, cleo):
        user = cleo.user
        ClientContact.objects.filter(pk=cleo.pk).update(deleted_at=timezone.now())
        assert every_call(Client(user), proposal) == [404] * 5


class TestWhat:
    def test_drafts_closed_and_replaced_are_left_out(self, mia, portal, deal, sent, proposal, cleo):
        second = sent(deal, [cleo])
        mia.ok("post", f"deals/{deal.id}/proposals/")
        client = portal(cleo)
        assert rows(client) == [str(second.id)]
        for state in ("accepted", "declined", "changes", "closed"):
            Proposal.objects.filter(pk=second.pk).update(state=state)
            assert rows(client) == ([] if state == "closed" else [str(second.id)]), state

    def test_newest_first_and_per_page(self, portal, mia, riverside, sent, cleo, ws):
        found = [sent(offer(FIXED, client=riverside, owner=mia.user), [cleo]) for _ in range(3)]
        client = portal(cleo)
        assert rows(client) == [str(proposal.id) for proposal in reversed(found)]

    def test_only_the_open_or_the_accepted_ones(self, portal, mia, riverside, sent, cleo):
        first, second = (sent(offer({"price": "100"}, client=riverside, owner=mia.user), [cleo]) for _ in range(2))
        client = portal(cleo)
        client.ok("post", f"proposals/{first.id}/answer/", said())
        found = {}
        for state in ("sent", "accepted", "other"):
            answer = client.ok("get", f"proposals/?state={state}")
            found[state] = (answer["total"], [row["id"] for row in answer["results"]])
        assert found["sent"] == (1, [str(second.id)])
        assert found["accepted"] == (1, [str(first.id)])
        assert found["other"][0] == 2

    def test_the_list_takes_the_same_queries(self, portal, mia, riverside, sent, cleo):
        def count():
            with CaptureQueriesContext(
                connection,
            ) as queries:
                rows(client)
            return len(queries)

        client = portal(cleo)
        sent(offer(FIXED, client=riverside, owner=mia.user), [cleo])
        rows(client)
        one = count()
        for _ in range(3):
            sent(offer(FIXED, client=riverside, owner=mia.user), [cleo])
        assert count() == one

    def test_nothing_of_the_deal_leaves(self, portal, proposal, cleo, deal):
        type(deal).objects.filter(pk=deal.pk).update(rough_value="98765")
        Service.objects.filter(name="Homepage").update(price="7654")
        client = portal(cleo)
        seen = [client.call("get", path).content.decode() for path in ("proposals/", f"proposals/{proposal.id}/")]
        seen.append(client.call("post", f"proposals/{proposal.id}/answer/", said()).content.decode())
        seen += [
            client.call("get", f"proposals/{proposal.id}/pdf/{copy}").content.decode() for copy in ("", "?copy=signed")
        ]
        for secret in (
            *("98765", "7654", "chance", "stage", "snapshot", "deal_id", str(deal.id), str(deal.budget_id)),
            *("internal_rate", "cost", "minutes", "planned", proposal.link_token),
        ):
            assert not any(secret in text for text in seen), secret

    def test_what_a_row_says(self, portal, proposal, cleo):
        [row] = portal(cleo).ok("get", "proposals/")["results"]
        assert (row["title"], row["number"], row["total"], row["currency"]) == (
            *("New website", "PRO-0001", "10000.00", "USD"),
        )
        assert (row["client_name"], row["owner_name"], row["per"]) == ("Riverside Coffee", "Mia Diaz", None)
        assert row["valid_until"] == str(proposal.valid_until)

    def test_accepting_signed_in_needs_no_code(self, portal, proposal, cleo):
        client = portal(cleo)
        answer = client.call("post", f"proposals/{proposal.id}/answer/", said())
        assert (answer.status_code, answer.data["state"]) == (200, "accepted")
        assert not any("code" in message.subject for message in mail.outbox)
        assert client.call("get", f"proposals/{proposal.id}/pdf/?copy=signed").status_code == 200

    def test_the_signed_copy_is_for_the_portal(self, portal, link, proposal, cleo, ada, pdf):
        assert portal(cleo).call("get", f"proposals/{proposal.id}/pdf/?copy=signed").status_code == 404
        portal(cleo).call("post", f"proposals/{proposal.id}/answer/", said())
        signed = portal(ada).call("get", f"proposals/{proposal.id}/pdf/?copy=signed")
        assert pdf.read(signed.content)["data"]["acceptance"]["name"] == "Cleo Park"
        assert "acceptance" not in pdf.read(link(proposal).call("get", "pdf/?copy=signed").content)["data"]

    def test_who_reads_the_note(self, portal, link, proposal, cleo, ben, ada):
        portal(cleo).call("post", f"proposals/{proposal.id}/answer/", said("changes"))
        page = f"proposals/{proposal.id}/"
        for contact in (cleo, ben):
            assert portal(contact).ok("get", page)["answer"]["note"] == "Can we start in March?"
        assert "March" not in portal(ada).call("get", page).content.decode()

    def test_view_as_client(self, admin, mia, riverside, proposal):
        base = f"/api/portal/northside/proposals/{proposal.id}/"
        preview = f"?preview={riverside.id}"
        page = admin.get(f"{base}{preview}")
        assert page.status_code == 200 and page.data["you"]["why_not"] == "preview"
        assert admin.get(f"/api/portal/northside/proposals/{preview}").data["total"] == 1
        for path in ("opened/", "answer/", "ask-again/"):
            assert admin.post(f"{base}{path}{preview}", said(), format="json").status_code == 403, path
        assert mia.get(f"{base}{preview}").status_code == 404
        proposal.refresh_from_db()
        assert proposal.first_opened_at is None

    def test_works_with_sales_turned_off(self, ws, portal, proposal, cleo):
        turn_off(ws, "sales")
        assert rows(portal(cleo)) == [str(proposal.id)]
        assert every_call(portal(cleo), proposal) == [200, 200, 204, 400, 200]

    def test_after_the_last_day(self, clock, portal, proposal, cleo):
        clock(f"{proposal.valid_until + timedelta(days=1)}T10:00:00+00:00")
        client = portal(cleo)
        [row] = client.ok("get", "proposals/")["results"]
        assert (row["state"], row["can_answer"]) == ("expired", False)
        assert client.call("post", f"proposals/{proposal.id}/ask-again/").status_code == 204


class TestInTheMenu:
    def sections(self, client):
        return client.ok("get", "")["sections"]

    def test_documents_appears_once(self, monkeypatch, portal, proposal, cleo, dana):
        client = portal(cleo)
        assert "documents" not in self.sections(client)
        client.call("post", f"proposals/{proposal.id}/answer/", said())
        assert self.sections(client).count("documents") == 1
        assert "documents" not in self.sections(portal(dana))
        # Also with a page that was shared
        monkeypatch.setattr("plane.utils.shared_pages.documents_section", lambda companies, contacts: "documents")
        assert self.sections(client).count("documents") == 1


def test_the_team_reads_the_answer_from_the_portal(mia, portal, proposal, cleo):
    portal(cleo).call("post", f"proposals/{proposal.id}/answer/", said())
    assert mia.ok("get", url(proposal))["answer"]["email"] == cleo.email
