# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""A payment plan from the services of a deal to the first invoice: sent, read, accepted, and never changed after."""

import json
from datetime import timedelta
from decimal import Decimal

import pytest
from django.db import connection
from django.test.utils import CaptureQueriesContext

from plane.bgtasks.planned_invoices_task import make_planned_invoices
from plane.bgtasks.proposal_task import document_of
from plane.db.models import (
    Budget,
    ClientCompanyProject,
    Deal,
    DealMember,
    InvoiceLine,
    Milestone,
    PaymentPlanPart,
    Proposal,
    ProposalAnswer,
    RecordActivity,
    Service,
)
from plane.tests.contract.app.billing.test_payments import at_once
from plane.tests.contract.app.budget.conftest import Person
from plane.tests.contract.app.budget.test_portal_budget import Client
from plane.tests.contract.app.deal.test_proposal_answers import said
from plane.tests.contract.app.deal.test_proposals import of_deal, price_of, url
from plane.tests.deals import HOURS, offer
from plane.utils.budget_periods import today_in
from plane.utils.deals import locked_deal
from plane.utils.documents import document_bytes
from plane.utils.modules import turn_off, turn_on
from plane.utils.proposal_snapshot import take

pytestmark = [pytest.mark.contract, pytest.mark.django_db, pytest.mark.usefixtures("pdf", "eager", "calm")]

BUILD = {"name": "Build", "billing": "fixed", "unit": "piece", "quantity": "1", "price": "8000"}
QUARTERS = (("At the start", "50"), ("Design", "25"), ("Launch", "25"))
FIRST = ["4000.00", "2000.00", "2000.00"]


def shown(text, amount, on=None, milestone=None):
    return {"line": "Build", "text": text, "amount": amount, "on": on, "milestone": milestone}


READ = [shown("At the start", "4000.00"), shown("Design", "2000.00"), shown("Launch", "2000.00")]


@pytest.fixture(autouse=True)
def _billing_on(ws):
    turn_on(ws, "clients")
    turn_on(ws, "billing")


@pytest.fixture
def shop(riverside, mia, cleo):
    """Mia's deal with Riverside: 40 hours at $100 and a shop for $8,000."""
    deal = offer(HOURS, BUILD, client=riverside, owner=mia.user)
    # As the app does: once it's won, it's hers to look after
    Budget.objects.filter(pk=deal.budget_id).update(owner=mia.user)
    return deal


def path_of(deal):
    line = Service.objects.get(budget=deal.budget_id, name="Build")
    return f"budgets/{deal.budget_id}/lines/{line.id}/payment-plan/"


def parts_of(shares=QUARTERS, **first):
    rows = [{"text": text, "share": share, "when": "click"} for text, share in shares]
    rows[0].update(first)
    return {"parts": rows}


def plan(person, deal, shares=QUARTERS, **first):
    return person.ok("put", path_of(deal), parts_of(shares, **first))


def reprice(price):
    Service.objects.filter(name="Build").update(price=price)


def amounts(name="Build"):
    return [str(part.amount) for part in PaymentPlanPart.objects.filter(service__name=name)]


def plan_in(content):
    return next(part["price"] for part in content["parts"] if part["id"] == "price").get("plan")


@pytest.fixture
def signed_in(link, cleo, django_capture_on_commit_callbacks):
    """Answers as Cleo, who's signed in."""

    def go(proposal, data=None):
        with django_capture_on_commit_callbacks(execute=True):
            return link(proposal, cleo.user).call("post", "answer/", data or said())

    return go


@pytest.fixture
def design(ws, web, riverside, shop):
    """A milestone Riverside can see, in the project of this deal."""
    ClientCompanyProject.objects.create(company=riverside, project=web)
    Budget.objects.filter(pk=shop.budget_id).update(project=web)
    return Milestone.objects.create(
        workspace=ws, project=web, company=riverside, name="Design done", date=today_in(ws) + timedelta(days=30)
    )


class TestSending:
    def test_the_pdf_has_the_same_plan(self, mia, shop, cleo, sent, pdf):
        plan(mia, shop)
        proposal = sent(shop, [cleo])
        assert plan_in(proposal.content) == READ
        assert plan_in(pdf.read(document_bytes(document_of(proposal)))["data"]) == READ
        assert mia.ok("get", url(proposal))["page"]["parts"] == proposal.content["parts"]

    def test_a_plan_that_does_not_fit_stops_it(self, mia, shop, cleo):
        plan(mia, shop)
        reprice("9000")
        draft = mia.ok("post", of_deal(shop))
        assert draft["missing"] == [{"code": "plan", "names": ["Build"]}] and "plan" not in price_of(draft)
        until = str(today_in(shop.workspace) + timedelta(days=30))
        data = {"revision": 1, "contact_ids": [str(cleo.id)], "message": "", "valid_until": until}
        answer = mia.call("post", url(draft, "send"), data)
        assert (answer.status_code, answer.data["error"], answer.data["missing"]) == (
            *(400, "One thing is missing before you can send this.", draft["missing"]),
        )
        proposal = Proposal.objects.get()
        assert (proposal.state, proposal.number, proposal.snapshot or None) == ("draft", "", None)
        plan(mia, shop)
        assert mia.ok("get", url(draft))["missing"] == []
        assert mia.call("post", url(draft, "send"), data).status_code == 200

    def test_everything_that_can_be_missing_at_once(self, mia, shop, cleo, riverside, ws):
        """The sentence counts them, so there has to be a word for the most there can be."""
        plan(mia, shop)
        reprice("9000")
        Service.objects.filter(name="Design").update(price=None)
        draft = mia.ok("post", of_deal(shop))
        mia.ok("patch", url(draft), {"revision": 1, "title": " "})
        type(cleo).objects.filter(pk=cleo.pk).update(can_approve=False)
        type(riverside).objects.filter(pk=riverside.pk).update(archived_at=shop.created_at, hourly_rate=None)
        lost = next(stage for stage in shop.workspace.deal_stages.all() if stage.kind == "lost")
        Deal.objects.filter(pk=shop.pk).update(stage=lost)
        answer = mia.call(
            "post", url(draft, "send"), {"revision": 2, "contact_ids": [], "message": "", "valid_until": None}
        )
        assert answer.status_code == 400, answer.data
        assert [row["code"] for row in answer.data["missing"]] == [
            *("title", "line_price", "plan", "approver", "deal_closed", "client_archived"),
        ]
        assert answer.data["error"].startswith("Six things are missing")

    def test_a_sent_version_never_changes(self, mia, shop, cleo, sent, link, design, ws):
        plan(mia, shop, when="milestone", milestone_id=str(design.id))
        proposal = sent(shop, [cleo])
        before = (proposal.content, proposal.snapshot, document_bytes(document_of(proposal)))
        assert plan_in(proposal.content)[0] == shown("At the start", "4000.00", milestone="Design done")
        read = link(proposal).call("get").data["parts"]
        steps = (
            lambda: Milestone.objects.filter(pk=design.pk).update(name="Something else"),
            lambda: (reprice("9000"), plan(mia, shop)),
            lambda: Milestone.objects.get(pk=design.pk).delete(),
            lambda: turn_off(ws, "billing"),
            lambda: Service.objects.get(name="Build").delete(),
        )
        for step in steps:
            step()
            again = Proposal.objects.get(pk=proposal.pk)
            assert (again.content, again.snapshot, document_bytes(document_of(again))) == before
            assert link(proposal).call("get").data["parts"] == read

    def test_the_next_version_has_the_new_plan(self, mia, shop, cleo, sent, link):
        plan(mia, shop)
        first = sent(shop, [cleo])
        reprice("9000")
        plan(mia, shop)
        second = sent(shop, [cleo])
        first.refresh_from_db()
        assert [part["amount"] for part in plan_in(first.content)] == FIRST
        assert [part["amount"] for part in plan_in(second.content)] == ["4500.00", "2250.00", "2250.00"]
        # An old link shows what counts
        assert plan_in(link(first).call("get").data) == plan_in(second.content)


class TestTheYes:
    def test_it_brings_the_plan_back(self, mia, shop, cleo, sent, signed_in, pdf):
        plan(mia, shop)
        proposal = sent(shop, [cleo])
        reprice("9000")
        plan(mia, shop)
        assert (amounts()[0], mia.ok("get", url(proposal))["has_changed"]) == ("4500.00", True)
        assert signed_in(proposal).status_code == 200
        assert amounts() == FIRST
        assert (Budget.objects.get().state, Service.objects.get(name="Build").price) == ("active", 8000)
        page = mia.ok("get", path_of(shop))
        assert (page["adds_up"], [part["share"] for part in page["parts"]]) == (True, ["50.00", "25.00", "25.00"])
        given = ProposalAnswer.objects.get()
        replaced = next(line for line in given.replaced_snapshot["lines"] if line["name"] == "Build")
        assert [part["amount"] for part in replaced["plan"]] == ["4500.00", "2250.00", "2250.00"]
        assert mia.ok("get", url(proposal))["answer"]["prices_back"] is True
        again = Proposal.objects.get()
        assert (again.content, again.snapshot) == (proposal.content, proposal.snapshot)
        signed = pdf.read(document_bytes(given.signed_document))["data"]
        assert plan_in(signed) == READ

    def test_only_the_plan_changed(self, mia, shop, cleo, sent, signed_in):
        plan(mia, shop)
        proposal = sent(shop, [cleo])
        assert mia.ok("get", url(proposal))["has_changed"] is False
        plan(mia, shop, (("Before", "50"), ("After", "50")))
        assert mia.ok("get", url(proposal))["has_changed"] is True
        assert signed_in(proposal).status_code == 200
        assert amounts() == FIRST
        assert mia.ok("get", url(proposal))["answer"]["prices_back"] is True
        assert not RecordActivity.objects.filter(verb="accepted", field="total").exists()
        row = RecordActivity.objects.filter(field="line_payment_plan").latest("created_at")
        assert (row.actor, row.is_money) == (None, True)

    def test_a_plan_they_never_read_goes(self, mia, shop, cleo, sent, signed_in):
        proposal = sent(shop, [cleo])
        plan(mia, shop)
        assert signed_in(proposal).status_code == 200
        assert amounts() == []

    def test_a_yes_that_changes_nothing_says_so_before(self, mia, shop, cleo, sent, signed_in, design):
        """Its milestone went, and no yes brings that back. The amounts are still what they read."""
        plan(mia, shop, when="milestone", milestone_id=str(design.id))
        proposal = sent(shop, [cleo])
        design.delete()
        assert mia.ok("get", url(proposal))["has_changed"] is False
        assert signed_in(proposal).status_code == 200
        assert mia.ok("get", url(proposal))["answer"]["prices_back"] is False

    @pytest.mark.parametrize("how", ["deleted", "for good", "another project"])
    def test_a_milestone_that_is_gone(self, mia, shop, cleo, sent, signed_in, design, make_project, how):
        plan(mia, shop, when="milestone", milestone_id=str(design.id))
        proposal = sent(shop, [cleo])
        plan(mia, shop, (("All of it", "100"),))
        if how == "another project":
            Budget.objects.update(project=make_project("NEW"))
        else:
            design.delete(soft=how == "deleted")
        assert signed_in(proposal).status_code == 200
        assert (Deal.objects.get().stage.kind, amounts()) == ("won", FIRST)
        first = PaymentPlanPart.objects.first()
        assert (first.when, first.milestone_id) == ("milestone", None)
        assert mia.ok("get", path_of(shop))["parts"][0]["milestone"] is None

    def test_the_line_was_deleted(self, mia, shop, cleo, sent, signed_in):
        plan(mia, shop)
        proposal, line = sent(shop, [cleo]), Service.objects.get(name="Build")
        mia.ok("delete", f"budgets/{shop.budget_id}/lines/{line.id}/")
        assert amounts() == []
        assert signed_in(proposal).status_code == 200
        assert Service.objects.get(name="Build").id == line.id and amounts() == FIRST

    def test_a_version_from_before_plans(self, mia, shop, cleo, sent, signed_in):
        proposal = sent(shop, [cleo])
        for row in proposal.snapshot["lines"]:
            row.pop("plan")
        Proposal.objects.filter(pk=proposal.pk).update(snapshot=proposal.snapshot)
        plan(mia, shop)
        assert mia.ok("get", url(proposal))["has_changed"] is False
        assert signed_in(proposal).status_code == 200
        assert amounts() == FIRST

    def test_written_down_by_the_team(self, admin, mia, shop, cleo, sent, django_capture_on_commit_callbacks):
        plan(mia, shop)
        proposal = sent(shop, [cleo])
        plan(mia, shop, (("All of it", "100"),))
        data = {"contact_id": str(cleo.id), "note": "On the phone", "tells_client": False}
        with django_capture_on_commit_callbacks(execute=True):
            admin.ok("post", url(proposal, "record-yes"), data)
        assert amounts() == FIRST
        row = RecordActivity.objects.filter(field="line_payment_plan").latest("created_at")
        assert row.actor == admin.user

    def test_a_client_is_never_the_author(self, mia, shop, cleo, sent, signed_in):
        plan(mia, shop)
        proposal = sent(shop, [cleo])
        reprice("9000")
        plan(mia, shop)
        signed_in(proposal)
        assert set(PaymentPlanPart.objects.values_list("created_by", "updated_by")) == {(None, None)}

    def test_the_first_part_becomes_a_draft(self, clock, mia, shop, cleo, sent, signed_in, ws):
        clock("2026-12-22T10:00:00+00:00")
        plan(mia, shop, when="date", on="2026-12-24")
        proposal = sent(shop, [cleo])
        clock("2026-12-23T10:00:00+00:00")
        reprice("9000")
        plan(mia, shop, when="date", on="2026-12-23")
        # Nobody bills what wasn't agreed
        make_planned_invoices()
        assert not InvoiceLine.objects.exists()
        assert signed_in(proposal).status_code == 200
        make_planned_invoices()
        assert not InvoiceLine.objects.exists()
        clock("2026-12-24T10:00:00+00:00")
        for _ in range(2):
            make_planned_invoices()
        [line] = InvoiceLine.objects.all()
        assert (line.amount, line.invoice.state, line.invoice.sent_at) == (Decimal(4000), "draft", None)

    @pytest.mark.parametrize("method", ["put", "delete"])
    def test_a_plan_saved_a_moment_too_late(self, mia, shop, monkeypatch, method):
        """The yes came between opening the plan and saving it."""
        plan(mia, shop)

        def won_while_waiting(*args):
            deal = locked_deal(*args)
            Budget.objects.filter(pk=deal.budget_id).update(state="active")
            return deal

        monkeypatch.setattr("plane.app.views.budget.base.locked_deal", won_while_waiting)
        answer = mia.call(method, path_of(shop), parts_of((("All of it", "100"),)))
        assert (answer.status_code, answer.data["error"]) == (
            *(409, "This deal was won a moment ago. Look at its budget before you change it."),
        )
        assert amounts() == FIRST

    def test_other_answers_leave_the_plan(self, mia, shop, cleo, sent, signed_in):
        plan(mia, shop)
        proposal = sent(shop, [cleo])
        plan(mia, shop, (("All of it", "100"),))
        assert signed_in(proposal, said("changes")).status_code == 200
        assert amounts() == ["8000.00"]


class TestWhoReadsIt:
    def test_clients(self, mia, shop, cleo, ben, ada, dana, sent, link, lumen):
        """Two clients. Everyone who reads the price reads the plan, and nobody gets an id."""
        plan(mia, shop)
        proposal = sent(shop, [cleo])
        theirs = offer(BUILD, client=lumen, owner=mia.user)
        path = f"proposals/{proposal.id}/"
        pages = [Client(contact.user).ok("get", path) for contact in (cleo, ada)]
        pages.append(link(proposal).call("get").data)
        ids = [str(part.id) for part in PaymentPlanPart.objects.all()]
        for page in pages:
            assert plan_in(page) == READ
            text = json.dumps(page, default=str)
            for secret in (*ids, str(shop.budget_id), "share", "snapshot", '"click"', "waiting"):
                assert secret not in text
        assert Client(dana.user).call("get", path).status_code == 404
        # Nor does the plan of one reach a page of the other
        assert plan_in(sent(theirs, [dana]).content) is None

    def test_the_team(self, admin, mia, noor, no_money, person, web, shop, cleo, sent):
        plan(mia, shop)
        proposal = sent(shop, [cleo])
        guest = person(role=5, projects=[web], name="Gina")
        for someone in (noor, no_money, guest):
            for call in (
                ("get", url(proposal), None),
                *((method, path_of(shop), parts_of()) for method in ("get", "put", "delete")),
            ):
                assert someone.call(*call).status_code in (403, 404)
        DealMember.objects.create(deal=shop, user=noor.user)
        assert plan_in(noor.ok("get", url(proposal))["page"]) == READ
        assert noor.call("put", path_of(shop), parts_of()).status_code == 403
        assert plan(admin, shop)["adds_up"]
        assert amounts() == FIRST

    def test_another_workspace(self, mia, shop, cleo, sent, other_ws):
        plan(mia, shop)
        proposal, south = sent(shop, [cleo]), Person(other_ws.owner, base="/api/workspaces/southside")
        turn_on(other_ws, "budgets")
        turn_on(other_ws, "sales")
        turn_on(other_ws, "billing")
        assert south.call("get", url(proposal)).status_code == 404
        for call in (("get", None), ("put", parts_of()), ("delete", None)):
            assert south.call(call[0], path_of(shop), call[1]).status_code == 404
        assert amounts() == FIRST

    def test_wrong_ids_in_the_body(self, mia, shop, riverside, lumen, design, make_project, other_ws):
        """A part of another deal, and milestones of another project and another workspace."""
        other = offer(BUILD, client=lumen, owner=mia.user)
        [theirs, *_] = mia.ok("put", path_of(other), parts_of())["parts"]
        elsewhere = Milestone.objects.create(
            workspace=design.workspace, project=make_project("OTH"), name="Secret", date=design.date
        )
        for first, error in (
            ({"id": theirs["id"]}, "One of these parts isn't there anymore. Load the page again."),
            ({"when": "milestone", "milestone_id": str(elsewhere.id)}, "Pick a milestone of this project."),
            ({"when": "milestone", "milestone_id": str(shop.id)}, "Pick a milestone of this project."),
        ):
            assert mia.refused("put", path_of(shop), parts_of(**first))[0] == error
        assert PaymentPlanPart.objects.filter(service__budget=shop.budget_id).count() == 0

    def test_a_secret_milestone(self, mia, shop, cleo, sent, link, design):
        """The team sees one that's only for them, and the page stays silent about it."""
        Milestone.objects.filter(pk=design.pk).update(company=None, name="Lay off Bob")
        plan(mia, shop, when="milestone", milestone_id=str(design.id))
        proposal = sent(shop, [cleo])
        assert plan_in(proposal.content)[0] == shown("At the start", "4000.00")
        for page in (link(proposal).call("get").data, mia.ok("get", url(proposal)), proposal.content):
            assert "Lay off Bob" not in json.dumps(page, default=str)

    def test_the_same_queries_with_more_lines(self, mia, shop, riverside):
        plan(mia, shop)
        many = offer(*({**BUILD, "name": f"Build {number}"} for number in range(6)), client=riverside, owner=mia.user)
        for line in many.budget.services.all():
            mia.ok("put", f"budgets/{many.budget_id}/lines/{line.id}/payment-plan/", parts_of())

        def asked(deal):
            draft = mia.ok("post", of_deal(deal))
            with CaptureQueriesContext(connection) as queries:
                assert len(price_of(mia.ok("get", url(draft)))["plan"]) % 3 == 0
            return len(queries)

        assert asked(shop) == asked(many)


@pytest.mark.django_db(transaction=True)
class TestAtTheSameMoment:
    def test_a_yes_while_someone_changes_the_plan(self, mia, link, shop, cleo, sent):
        plan(mia, shop)
        proposal = sent(shop, [cleo])
        document_of(proposal)
        yes, change = at_once(
            lambda: link(proposal, cleo.user).call("post", "answer/", said()),
            lambda: Person(mia.user).call("put", path_of(shop), parts_of((("Before", "50"), ("After", "50")))),
        )
        assert yes.status_code == 200, yes
        # Too late, or put back
        assert change.status_code in (200, 409), change
        assert (Budget.objects.get().state, amounts()) == ("active", FIRST)

    def test_sending_while_someone_changes_the_plan(self, mia, shop, cleo, sent):
        plan(mia, shop)
        draft = mia.ok("post", of_deal(shop))
        until = str(today_in(shop.workspace) + timedelta(days=30))
        data = {"revision": 1, "contact_ids": [str(cleo.id)], "message": "", "valid_until": until}
        going, change = at_once(
            lambda: Person(mia.user).call("post", url(draft, "send"), data),
            lambda: Person(mia.user).call("put", path_of(shop), parts_of((("Before", "50"), ("After", "50")))),
        )
        assert (going.status_code, change.status_code) == (200, 200), (going, change)
        proposal = Proposal.objects.get()
        build = next(line for line in proposal.snapshot["lines"] if line["name"] == "Build")
        read = [(part["text"], part["amount"]) for part in plan_in(proposal.content)]
        # One plan or the other, and what's read is what's kept
        assert read == [(part["text"], part["amount"]) for part in build["plan"]]
        assert read in (
            [("Before", "4000.00"), ("After", "4000.00")],
            [("At the start", "4000.00"), ("Design", "2000.00"), ("Launch", "2000.00")],
        )

    def test_two_yeses_give_one_plan(self, mia, link, shop, cleo, sent):
        plan(mia, shop)
        proposal = sent(shop, [cleo])
        reprice("9000")
        plan(mia, shop)
        document_of(proposal)
        press = [lambda: link(proposal, cleo.user).call("post", "answer/", said())] * 4
        assert sorted(answer.status_code for answer in at_once(*press)) == [200, 409, 409, 409]
        assert amounts() == FIRST
        assert take(Deal.objects.get())["lines"][1]["plan"][0]["amount"] == "4000.00"
