# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Writing proposals and sending them."""

from unittest import mock

import pytest
from django.db import IntegrityError, transaction

from plane.bgtasks.deletion_task import soft_delete_related_objects
from plane.db.models import DealMember, Proposal, ProposalAnswer, ProposalRecipient, RecordActivity, Service
from plane.tests.contract.app.budget.conftest import Person
from plane.tests.deals import FIXED, offer
from plane.utils.activity import record_activity
from plane.utils.deals import stages_of
from plane.utils.modules import turn_off, turn_on
from plane.utils.proposal_snapshot import take

pytestmark = [pytest.mark.contract, pytest.mark.django_db]

HOURS_WITHOUT_PRICE = {"name": "Copywriting", "quantity": "10"}
SENT_STAYS = "This version was sent, so it stays as it is. Make a new version to change something."


def of_deal(deal):
    return f"deals/{deal.id}/proposals/"


def url(proposal, *path):
    return "/".join(["proposals", proposal["id"] if isinstance(proposal, dict) else str(proposal.id), *path, ""])


def price_of(proposal):
    return next(part["price"] for part in proposal["page"]["parts"] if part["id"] == "price")


@pytest.fixture
def draft(mia, deal):
    return mia.ok("post", of_deal(deal))


def refused(make):
    with pytest.raises(IntegrityError), transaction.atomic():
        make()


class TestRecords:
    @pytest.mark.parametrize("state", ["draft", "sent"])
    def test_one_draft_and_one_sent_version_per_deal(self, admin, bakery, propose, version_of, state):
        deal, other = propose(admin, bakery), propose(admin, bakery)
        version_of(deal, 1, state="declined")
        version_of(deal, 2, state="declined")
        version_of(deal, 3, state=state)
        version_of(other, 1, state=state)
        refused(lambda: version_of(deal, 4, state=state))
        refused(lambda: version_of(deal, 2, state="replaced"))

    def test_an_answer_is_unique(self, admin, bakery, propose, version_of):
        proposal = version_of(propose(admin, bakery), 1, state="accepted")
        ProposalAnswer.objects.create(proposal=proposal, answer="accepted", name="Cleo Park")
        refused(lambda: ProposalAnswer.objects.create(proposal=proposal, answer="declined", name="Ben Ode"))

    def test_nobody_gets_it_twice(self, admin, bakery, propose, version_of, make_contact):
        proposal, cleo = version_of(propose(admin, bakery), 1), make_contact(bakery, "Cleo Park")
        ProposalRecipient.objects.create(proposal=proposal, contact=cleo, name=cleo.name, email=cleo.email)
        refused(lambda: ProposalRecipient.objects.create(proposal=proposal, contact=cleo, name="", email="x@x.test"))

    def test_a_draft_publishes_no_events(self, admin, bakery, propose, version_of, django_capture_on_commit_callbacks):
        draft = version_of(propose(admin, bakery), 1)
        sent = version_of(propose(admin, bakery), 1, state="sent", number="PRO-0001")
        with mock.patch("plane.utils.activity.publish_event.delay") as published:
            with django_capture_on_commit_callbacks(execute=True):
                record_activity(draft, "created", actor=admin.user)
                record_activity(sent, "sent", actor=admin.user)
        assert [call.args[0]["record_id"] for call in published.call_args_list] == [str(sent.id)]
        assert set(RecordActivity.objects.filter(record_type="proposal").values_list("record_id", flat=True)) == {
            *(draft.id, sent.id)
        }
        assert sent.webhook_data() == {
            **{"deal_id": str(sent.deal_id), "number": "PRO-0001"},
            **{"version": 1, "state": "sent"},
        }

    def test_deleting_a_contact_keeps_their_name(self, admin, bakery, propose, version_of, make_contact):
        proposal, cleo = version_of(propose(admin, bakery), 1, state="accepted"), make_contact(bakery, "Cleo Park")
        kept = {"contact": cleo, "name": "Cleo Park", "email": cleo.email}
        recipient = ProposalRecipient.objects.create(proposal=proposal, **kept)
        answer = ProposalAnswer.objects.create(proposal=proposal, answer="accepted", **kept)
        cleo.delete()
        soft_delete_related_objects("db", "clientcontact", cleo.id)
        for row in (recipient, answer):
            row.refresh_from_db()
            assert (row.contact_id, row.name, row.deleted_at) == (None, "Cleo Park", None)


class TestWriting:
    def test_a_new_proposal_is_built_from_the_deal(self, mia, deal, cleo, ben):
        proposal = mia.ok("post", of_deal(deal))
        assert (proposal["version"], proposal["number"], proposal["title"]) == (1, "", "New website")
        assert (proposal["state"], proposal["language"], proposal["valid_until"]) == ("draft", "en", None)
        assert [part["id"] for part in proposal["parts"]] == ["intro", "included", "price", "dates", "terms"]
        assert price_of(proposal)["subtotal"] == proposal["total"] == proposal["deal_total"] == "10000.00"
        assert (proposal["currency"], proposal["has_changed"], proposal["missing"]) == ("USD", False, [])
        assert proposal["contacts"] == [
            {"id": str(cleo.id), "name": "Cleo Park", "email": cleo.email, "can_approve": True, "is_main": False},
            {"id": str(ben.id), "name": "Ben Ode", "email": ben.email, "can_approve": False, "is_main": False},
        ]
        assert (proposal["link"], proposal["answer"], proposal["recipients"]) == (None, None, [])
        assert (proposal["page"]["client_name"], proposal["page"]["sent_by"]) == ("Riverside Coffee", "Mia Diaz")
        assert proposal["can_edit"] is True
        [made] = RecordActivity.objects.filter(record_type="proposal")
        assert (made.verb, made.actor) == ("created", mia.user)

    def test_in_the_clients_language(self, mia, deal, riverside, version_of):
        type(riverside).objects.update(language="nl")
        first = mia.ok("post", of_deal(deal))
        assert (first["language"], first["page"]["language"]) == ("nl", "nl")
        # The last one they got says it better
        version_of(offer(client=riverside), 1, state="declined", sent_at="2026-12-01T10:00Z")
        type(riverside).objects.update(language="de")
        Proposal.objects.filter(state="declined").update(language="fr")
        assert mia.ok("post", of_deal(offer(client=riverside, owner=mia.user)))["language"] == "fr"

    def test_the_draft_follows_the_deal(self, mia, deal, draft):
        Service.objects.filter(name="Homepage").update(price="7500")
        again = mia.ok("get", url(draft))
        assert (again["total"], again["deal_total"], price_of(again)["total"]) == ("11500.00",) * 3

    def test_saving_a_draft(self, mia, draft):
        parts = [{**part, "html": f"<p>{part['id']}</p>"} for part in reversed(draft["parts"])]
        parts[0]["title"], parts[1]["is_hidden"] = "The small print", True
        data = {
            **{"title": "Shop", "parts": parts, "price_shows": "sections", "shows_hours": True, "language": "de"},
            **{"shows_not_billed": True, "message": "Hi Cleo", "starts_on": "2027-02-01", "ends_on": "2027-04-30"},
            "valid_until": "2027-01-21",
        }
        saved = mia.ok("patch", url(draft), {"revision": 1, **data})
        assert {name: str(saved[name]) if "_on" in name or "_until" in name else saved[name] for name in data} == data
        assert saved["revision"] == 2
        assert [part["id"] for part in saved["page"]["parts"]] == ["terms", "price", "included", "intro"]
        # Every second of typing in the history would bury the rest
        assert RecordActivity.objects.filter(record_type="proposal").count() == 1
        mia.ok("patch", url(draft), {"revision": 2, "starts_on": None, "ends_on": None, "valid_until": None})

    def test_text_is_made_safe_when_its_saved(self, mia, draft):
        parts = [{**part, "html": "<p>Hi<script>alert(1)</script></p>"} for part in draft["parts"]]
        saved = mia.ok("patch", url(draft), {"revision": 1, "parts": parts})
        assert {part["html"] for part in saved["parts"]} == {"<p>Hi</p>"}

    def test_the_next_version_starts_from_the_last_one(self, mia, deal, version_of):
        parts = [
            {"id": part, "title": "", "html": f"<p>{part}</p>", "is_hidden": part == "dates"}
            for part in ("terms", "price", "intro", "included", "dates")
        ]
        kept = {
            **{"title": "Shop", "parts": parts, "price_shows": "total", "shows_hours": True},
            **{"shows_not_billed": True, "starts_on": "2027-02-01", "ends_on": "2027-04-30"},
        }
        first = version_of(deal, 1, state="declined", valid_until="2027-01-21", message="Hi Cleo", **kept)
        Proposal.objects.update(language="de")
        ProposalRecipient.objects.create(proposal=first, name="Cleo Park")
        second = mia.ok("post", of_deal(deal))
        assert (second["version"], second["number"], second["state"]) == (2, "PRO-0001", "draft")
        assert {name: str(second[name]) if "_on" in name else second[name] for name in kept} == kept
        assert (second["language"], second["valid_until"], second["message"]) == ("de", None, "")
        assert (second["recipients"], second["revision"], second["link"]) == ([], 1, None)

    def test_one_draft_at_a_time(self, mia, deal, draft):
        answer = mia.call("post", of_deal(deal))
        assert (answer.status_code, answer.data["error"]) == (
            *(409, "There's a draft already. Finish that one or delete it."),
        )

    @pytest.mark.parametrize("kind", ["won", "lost"])
    def test_a_deal_that_ended_gets_no_new_version(self, mia, ws, deal, kind):
        type(deal).objects.update(stage=next(stage for stage in stages_of(ws) if stage.kind == kind))
        error, _ = mia.refused("post", of_deal(deal))
        assert error == "This deal is closed. Reopen it to make a new version."

    @pytest.mark.parametrize("state", ["sent", "accepted", "declined", "changes", "closed", "replaced"])
    def test_a_sent_version_cannot_change(self, mia, deal, version_of, state):
        proposal = version_of(deal, 1, state=state, content={"title": "New website", "parts": []}, snapshot=take(deal))
        for method, data in (("patch", {"revision": 1, "title": "Shop"}), ("delete", None)):
            assert mia.refused(method, url(proposal), data)[0] == SENT_STAYS
        proposal.refresh_from_db()
        assert (proposal.title, proposal.revision, proposal.deleted_at) == ("New website", 1, None)

    def test_deleting_a_draft(self, mia, deal, draft):
        assert mia.call("delete", url(draft)).status_code == 204
        assert mia.ok("get", of_deal(deal))["versions"] == []
        assert mia.call("get", url(draft)).status_code == 404
        assert mia.ok("post", of_deal(deal))["version"] == 1
        verbs = RecordActivity.objects.filter(record_id=draft["id"]).values_list("verb", flat=True)
        assert set(verbs) == {"created", "deleted"}

    def test_two_people_editing(self, mia, admin, draft):
        mia.ok("patch", url(draft), {"revision": 1, "title": "Mia's"})
        answer = admin.call("patch", url(draft), {"revision": 1, "title": "Tess's"})
        assert (answer.status_code, answer.data) == (
            409,
            {
                "code": "changed",
                "error": "Someone else changed this proposal. Reload to see their version.",
            },
        )
        assert mia.ok("get", url(draft))["title"] == "Mia's"


def without(parts, *ids):
    return [part for part in parts if part["id"] not in ids]


def changed(parts, part_id, **fields):
    return [{**part, **(fields if part["id"] == part_id else {})} for part in parts]


class TestWhatCantBeSaved:
    @pytest.mark.parametrize(
        "make",
        [
            lambda parts: without(parts, "terms"),
            lambda parts: [*without(parts, "terms"), parts[0]],
            lambda parts: [*parts, parts[0]],
            lambda parts: changed(parts, "terms", id="plan"),
            lambda parts: changed(parts, "price", is_hidden=True),
            lambda parts: changed(parts, "terms", html=f"<p>{'x' * 200_001}</p>"),
            lambda parts: changed(parts, "terms", title="x" * 201),
            lambda parts: changed(parts, "terms", html=None),
            lambda parts: ["terms"],
            lambda parts: {"id": "terms"},
            lambda parts: None,
        ],
    )
    def test_wrong_parts_are_refused(self, mia, draft, make):
        error, field = mia.refused("patch", url(draft), {"revision": 1, "title": "Shop", "parts": make(draft["parts"])})
        assert (field, bool(error)) == ("parts", True)
        assert mia.ok("get", url(draft)) == {**draft, "page": mock.ANY}

    @pytest.mark.parametrize(
        ("data", "field"),
        [
            ({"language": "xx"}, "language"),
            ({"price_shows": "everything"}, "price_shows"),
            ({"title": "x" * 201}, "title"),
            ({"message": "x" * 5001}, "message"),
            ({"valid_until": "soon"}, "valid_until"),
        ],
    )
    def test_other_fields(self, mia, draft, data, field):
        assert mia.refused("patch", url(draft), {"revision": 1, **data})[1] == field

    def test_a_revision_is_needed(self, mia, draft):
        assert mia.refused("patch", url(draft), {"title": "Shop"})[1] == "revision"

    def test_dates_that_end_before_they_start(self, mia, draft):
        text = ("The last day can't be before the first.", "ends_on")
        dates = {"starts_on": "2027-02-02", "ends_on": "2027-02-01"}
        assert mia.refused("patch", url(draft), {"revision": 1, **dates}) == text
        mia.ok("patch", url(draft), {"revision": 1, "starts_on": "2027-02-02"})
        # The other one was saved before
        assert mia.refused("patch", url(draft), {"revision": 2, "ends_on": "2027-02-01"}) == text
        mia.ok("patch", url(draft), {"revision": 2, "ends_on": "2027-02-02"})


class TestTheLists:
    def test_the_versions_of_a_deal(self, mia, deal, version_of):
        version_of(deal, 1, state="replaced", subtotal="9000", snapshot=take(deal))
        sent = {"valid_until": "2020-01-21", "subtotal": "12000", "snapshot": take(deal)}
        second = version_of(deal, 2, state="changes", **sent)
        ProposalAnswer.objects.create(
            proposal=second, answer="changes", name="Cleo Park", answered_at="2026-12-23T10:00Z"
        )
        third = mia.ok("post", of_deal(deal))
        answer = mia.ok("get", of_deal(deal))
        assert (answer["can_edit"], answer["has_draft"]) == (True, True)
        assert [(row["version"], row["state"], row["total"]) for row in answer["versions"]] == [
            *((3, "draft", "10000.00"), (2, "changes", "12000.00"), (1, "replaced", "9000.00"))
        ]
        newest, asked = answer["versions"][:2]
        assert (newest["id"], newest["number"], newest["title"]) == (third["id"], "PRO-0001", "New website")
        assert (asked["answered_by"], str(asked["answered_at"])[:10], asked["currency"]) == (
            *("Cleo Park", "2026-12-23", "USD"),
        )
        # Nothing about the client's answer is in the row of one without
        assert (newest["answered_by"], newest["answered_at"], newest["sent_at"]) == ("", None, None)

    def test_an_offer_that_ended(self, mia, deal, version_of, clock):
        version_of(deal, 1, state="sent", valid_until="2027-01-21", subtotal="1", snapshot=take(deal), content={})
        for moment, state in (("2027-01-21T12:00:00Z", "sent"), ("2027-01-22T12:00:00Z", "expired")):
            clock(moment)
            assert mia.ok("get", of_deal(deal))["versions"][0]["state"] == state

    def test_the_proposals_of_a_client(self, admin, mia, noor, deal, riverside, lumen, version_of):
        version_of(deal, 1, state="replaced", subtotal="9000", snapshot=take(deal))
        version_of(deal, 2, state="sent", subtotal="10000", snapshot=take(deal))
        other = offer(FIXED, client=riverside, owner=noor.user, name="Secret pitch", kind="retainer")
        version_of(other)
        version_of(offer(FIXED, client=lumen, owner=mia.user, name="Of someone else"))
        path = f"clients/{riverside.id}/proposals/"
        found = admin.ok("get", path)
        assert found["total"] == 2
        assert {(row["deal_name"], row["version"], row["total"], row["per"]) for row in found["results"]} == {
            *(("New website", 2, "10000.00", None), ("Secret pitch", 1, "6000.00", "month"))
        }
        # Only the deals someone can open
        assert [row["deal_id"] for row in mia.ok("get", path)["results"]] == [str(deal.id)]

    def test_a_client_without_money(self, no_money, deal, riverside):
        assert no_money.call("get", f"clients/{riverside.id}/proposals/").status_code in (403, 404)

    def test_the_same_number_of_queries_for_more(
        self, admin, riverside, mia, version_of, django_assert_max_num_queries
    ):
        for _ in range(6):
            version_of(offer(FIXED, HOURS_WITHOUT_PRICE, client=riverside, owner=mia.user))
        with django_assert_max_num_queries(25):
            assert admin.ok("get", f"clients/{riverside.id}/proposals/")["total"] == 6


class TestWhoMay:
    @pytest.fixture
    def everyone(self, admin, mia, noor, person, web, deal):
        DealMember.objects.create(deal=deal, user=noor.user)
        return {
            **{"admin": admin, "owner": mia, "added": noor},
            "sees every amount": person(money="all", projects=[web], name="Ann"),
            "guest": person(role=5, projects=[web], name="Gus"),
        }

    @pytest.mark.parametrize(
        ("who", "reads", "writes"),
        [
            *(("admin", 200, 201), ("owner", 200, 201), ("added", 200, 403)),
            *(("sees every amount", 404, 404), ("guest", 403, 403)),
        ],
    )
    def test_reading_and_writing(self, everyone, deal, who, reads, writes, version_of):
        reader = everyone[who]
        assert reader.call("get", of_deal(deal)).status_code == reads
        assert reader.call("post", of_deal(deal)).status_code == writes
        draft = Proposal.objects.first() or version_of(deal)
        assert reader.call("get", url(draft)).status_code == reads
        expected = 200 if writes == 201 else writes
        assert reader.call("patch", url(draft), {"revision": 1, "title": "Mine"}).status_code == expected
        assert reader.call("delete", url(draft)).status_code == (204 if writes == 201 else writes)
        assert Proposal.objects.exists() is (writes != 201)

    def test_someone_who_only_reads_gets_no_link(self, everyone, deal, version_of):
        content = {"title": "New website", "parts": []}
        sent = version_of(deal, 1, state="sent", link_token="k" * 43, snapshot=take(deal), content=content)
        assert everyone["owner"].ok("get", url(sent))["link"]["is_on"] is True
        page = everyone["added"].ok("get", url(sent))
        assert (page["can_edit"], page["link"], "k" * 43 in str(page)) == (False, None, False)
        assert everyone["added"].ok("get", of_deal(deal))["can_edit"] is False

    @pytest.mark.parametrize("state", ["draft", "sent"])
    def test_someone_who_only_reads_gets_no_contacts(self, everyone, deal, version_of, cleo, ben, state):
        """The people of a client are for whoever works for them, see ``contacts_for``."""
        proposal = version_of(deal, 1, state=state, snapshot=take(deal), content={"title": "New website", "parts": []})
        assert len(everyone["owner"].ok("get", url(proposal))["contacts"]) == 2
        page = everyone["added"].ok("get", url(proposal))
        assert page["contacts"] == [] and ben.email not in str(page)

    def test_another_workspace(self, other_ws, mia, deal, draft, riverside):
        turn_on(other_ws, "sales")
        olga = Person(other_ws.owner, "/api/workspaces/southside")
        for method, path in [
            *(("get", of_deal(deal)), ("post", of_deal(deal)), ("get", f"clients/{riverside.id}/proposals/")),
            *((method, url(draft)) for method in ("get", "patch", "delete")),
        ]:
            assert olga.call(method, path, {"revision": 1}).status_code == 404, (method, path)
        assert mia.ok("get", url(draft))["revision"] == 1

    def test_module_off_is_404(self, ws, admin, deal, draft, riverside):
        turn_off(ws, "sales")
        for path in (of_deal(deal), url(draft), f"clients/{riverside.id}/proposals/"):
            assert admin.call("get", path).status_code == 404


class TestInTheTimeline:
    def test_only_for_people_who_can_open_the_deal(self, admin, mia, noor, deal, draft, riverside):
        noor_too = offer(client=riverside, owner=noor.user, name="Noor's")
        mia.ok("delete", url(draft))
        for reader, path, verbs in (
            (mia, f"deals/{deal.id}/timeline/", ["deleted", "created"]),
            (admin, f"clients/{riverside.id}/timeline/", ["deleted", "created"]),
            (noor, f"clients/{riverside.id}/timeline/", []),
            (noor, f"deals/{noor_too.id}/timeline/", []),
        ):
            rows = [row for row in reader.ok("get", path)["results"] if row.get("record_type") == "proposal"]
            assert [row["verb"] for row in rows] == verbs, path
            assert {row["title"] for row in rows} <= {"New website"}
        assert noor.call("get", f"activity/proposal/{draft['id']}/").status_code == 404
