# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Every address of Sales at once: who gets no amounts, who doesn't find a deal, and who can't change one.

A new address that isn't in these lists fails the last test.
"""

from uuid import uuid4

import pytest

from plane.app.urls import contact, deal, proposal, team_note
from plane.db.models import DealMember, DealStep, Proposal, TeamNote
from plane.tests.contract.app.budget.conftest import Person
from plane.tests.contract.app.budget.test_money_access import _fields
from plane.tests.factories import UserFactory, WorkspaceFactory, WorkspaceMemberFactory
from plane.utils.modules import turn_off, turn_on

pytestmark = [pytest.mark.contract, pytest.mark.django_db]

LINE = {"name": "Design", "quantity": "40", "price": "123.45"}
MONEY = {"value", "amount", "rough_value", "counts_as", "weighted", "price", "total", "totals", "chance", "note"}
NOBODY = str(uuid4())

# About one deal: (address, what's sent) for every method. {step}, {note} and {proposal} belong to the deal
READS = [
    *("deals/{deal}/", "deals/{deal}/start/", "deals/{deal}/timeline/", "activity/deal/{deal}/"),
    *("deals/{deal}/proposals/", "proposals/{proposal}/", "proposals/{proposal}/pdf/", "activity/proposal/{proposal}/"),
    "proposals/{proposal}/files/{asset}/",
]
WRITES = [
    ("patch", "deals/{deal}/", {"name": "Mine"}),
    ("delete", "deals/{deal}/", None),
    ("post", "deals/{deal}/move/", {"stage_id": NOBODY}),
    ("put", "deals/{deal}/kind/", {"kind": "retainer"}),
    ("put", "deals/{deal}/people/", {"user_ids": []}),
    ("post", "deals/{deal}/win/", {"start": None}),
    ("post", "deals/{deal}/start/", {}),
    ("post", "deals/{deal}/lose/", {"reason_id": NOBODY}),
    ("post", "deals/{deal}/reopen/", None),
    ("post", "deals/{deal}/steps/", {"text": "Call them"}),
    ("patch", "deal-steps/{step}/", {"is_done": True}),
    ("delete", "deal-steps/{step}/", None),
    ("post", "deals/{deal}/proposals/", None),
    ("patch", "proposals/{proposal}/", {"revision": 1, "title": "Mine"}),
    ("delete", "proposals/{proposal}/", None),
    ("post", "proposals/{proposal}/send/", {"revision": 1, "contact_ids": [], "valid_until": None}),
    ("post", "proposals/{proposal}/remind/", None),
    ("post", "proposals/{proposal}/emails/", {"recipient_id": NOBODY}),
    ("post", "proposals/{proposal}/recipients/", {"contact_id": NOBODY}),
    ("patch", "proposals/{proposal}/link/", {"is_on": False}),
    ("post", "proposals/{proposal}/link/", None),
    ("post", "proposals/{proposal}/files/", {"name": "Yes.pdf", "type": "application/pdf", "size": 10}),
    (
        *("post", "proposals/{proposal}/record-yes/"),
        {"contact_id": NOBODY, "note": "On the phone", "tells_client": False},
    ),
]
# Whoever opens the deal can write notes on it, and only change their own
NOTES = [
    ("post", "deals/{deal}/notes/", {"html": "<p>Mine</p>"}),
    ("patch", "team-notes/{note}/", {"html": "<p>Mine</p>"}),
    ("delete", "team-notes/{note}/", None),
]


@pytest.fixture
def pitch(mia, make_deal):
    """The ids that go into an address."""
    page = make_deal(mia, name="Secret pitch", lines=[LINE], rough_value="9876.00")
    mia.ok("post", f"deals/{page['id']}/steps/", {"text": "Send the plan"})
    mia.ok("post", f"deals/{page['id']}/notes/", {"html": "<p>They have 9876 to spend</p>"})
    mia.ok("post", f"deals/{page['id']}/proposals/")
    made = {"step": DealStep, "note": TeamNote, "proposal": Proposal}
    return {"deal": page["id"], "asset": NOBODY, **{name: str(model.objects.get().id) for name, model in made.items()}}


class TestWhoCantOpenIt:
    @pytest.fixture(params=["another member", "sees every amount", "no money", "another workspace"])
    def reader(self, request, person, web, noor, no_money):
        if request.param == "another workspace":
            user = UserFactory(first_name="Olga")
            workspace = WorkspaceFactory(name="Southside", slug="southside", owner=user)
            WorkspaceMemberFactory(workspace=workspace, member=user, role=20)
            turn_on(workspace, "sales")
            return Person(user, "/api/workspaces/southside")
        everything = person(money="all", projects=[web], name="Ann")
        return {"another member": noor, "sees every amount": everything, "no money": no_money}[request.param]

    def test_it_isnt_there(self, reader, pitch):
        for path in READS:
            answer = reader.call("get", path.format(**pitch))
            assert answer.status_code == 404, path
        for method, path, data in WRITES + NOTES:
            answer = reader.call(method, path.format(**pitch), data)
            assert answer.status_code == 404, (method, path, answer.data)
            assert "Secret pitch" not in str(answer.data)


class TestWhoOnlyReadsIt:
    def test_nothing_can_be_changed(self, pitch, noor):
        DealMember.objects.create(deal_id=pitch["deal"], user=noor.user)
        before = noor.ok("get", f"deals/{pitch['deal']}/")
        for method, path, data in WRITES:
            answer = noor.call(method, path.format(**pitch), data)
            assert answer.status_code == 403, (method, path, answer.data)
        for method, path, data in NOTES[1:]:
            assert noor.call(method, path.format(**pitch), data).status_code == 403, (method, path)
        assert noor.ok("get", f"deals/{pitch['deal']}/") == before
        assert noor.call("post", NOTES[0][1].format(**pitch), NOTES[0][2]).status_code == 201


class TestWithoutMoney:
    def test_no_answer_holds_an_amount_or_a_deal(self, pitch, no_money, bakery):
        pages = ["deals/", "deals/board/", "deal-steps/mine/", "contacts/", "clients/", f"clients/{bakery.id}/summary/"]
        for page in pages:
            answer = no_money.call("get", page)
            assert answer.status_code == 200, page
            # A list says how many there are
            assert not _fields(answer.data) & (MONEY - {"total"}), page
            for secret in ("Secret pitch", "9876", "123.45", "4938", "They have"):
                assert secret not in answer.content.decode(), (page, secret)

    def test_what_is_closed(self, pitch, no_money, bakery):
        for path in ("deal-stages/", "lost-reasons/", "deal-views/", f"clients/{bakery.id}/timeline/"):
            assert no_money.call("get", path).status_code == 403, path
        for path, data in (
            ("deals/", {"name": "Mine", "client_id": str(bakery.id)}),
            ("deal-views/", {"name": "Mine"}),
            (f"clients/{bakery.id}/notes/", {"html": "<p>Mine</p>"}),
        ):
            assert no_money.call("post", path, data).status_code == 403, path


class TestSalesOff:
    def test_every_address_is_gone(self, ws, admin, pitch):
        turn_off(ws, "sales")
        ids = {f"{name}_id": value for name, value in pitch.items()}
        for route in [*deal.urlpatterns, *proposal.urlpatterns]:
            path = str(route.pattern).partition("<str:slug>/")[2]
            for name in (
                "deal_id",
                "step_id",
                "stage_id",
                "reason_id",
                "view_id",
                "proposal_id",
                "company_id",
                "asset_id",
            ):
                path = path.replace(f"<uuid:{name}>", ids.get(name, NOBODY))
            for method in ("get", "post", "patch", "put", "delete"):
                if hasattr(route.callback.view_class, method):
                    assert admin.call(method, path, {}).status_code == 404, (method, path)
        for method, path, data in [("get", READS[2], None), *NOTES]:
            assert admin.call(method, path.format(**pitch), data).status_code == 404, (method, path)


def test_every_address_is_in_a_list():
    """So a new one gets the same questions."""
    listed = {path.replace("{", "<uuid:").replace("}", "_id>") for path in READS}
    listed |= {path.replace("{", "<uuid:").replace("}", "_id>") for _, path, _ in WRITES + NOTES}
    routes = [*contact.urlpatterns, *deal.urlpatterns, *proposal.urlpatterns, *team_note.urlpatterns]
    paths = {str(route.pattern).partition("<str:slug>/")[2] for route in routes}
    about_one = {
        path for path in paths if any(name in path for name in ("deal_id", "step_id", "note_id", "proposal_id"))
    }
    assert about_one <= listed, about_one - listed
