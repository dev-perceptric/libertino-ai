# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

# Fixtures come in by import and are used by name
# ruff: noqa: F401, F811

"""What the team writes about deals and clients, and the one list with everything that happened."""

from types import SimpleNamespace
from unittest import mock

import pytest
from django.db import connection
from django.test.utils import CaptureQueriesContext
from django.utils import timezone
from rest_framework.test import APIClient

from plane.db.models import (
    ClientContact,
    ClientCompanyProject,
    Deal,
    DealMember,
    FileAsset,
    Notification,
    RecordActivity,
    TeamNote,
)
from plane.tests.contract.app.budget.conftest import Person as Reader
from plane.tests.contract.app.deal.conftest import (
    admin,
    bakery,
    budget_ws,
    clock,
    make_client,
    make_deal,
    make_item,
    make_project,
    mia,
    no_money,
    noor,
    person,
    web,
    ws,
)
from plane.tests.factories import UserFactory
from plane.tests.team import other_ws, while_open
from plane.utils.modules import turn_off, turn_on

pytestmark = [pytest.mark.contract, pytest.mark.django_db]


@pytest.fixture(autouse=True)
def storage(monkeypatch):
    """No files leave this machine."""
    fake = mock.Mock()
    fake.return_value.generate_presigned_post.return_value = {"url": "http://storage", "fields": {}}
    fake.return_value.generate_presigned_url.return_value = "http://storage/file"
    monkeypatch.setattr("plane.app.views.team_note.S3Storage", fake)
    return fake.return_value


def tag(user):
    ids = f'id="x" entity_identifier="{user.id}" entity_name="user_mention"'
    return f"<mention-component {ids}></mention-component>"


def upload(reader, name="brief.pdf"):
    """A file that was uploaded, ready to put under a note."""
    started = reader.ok("post", "team-note-files/", {"name": name, "type": "application/pdf", "size": 4821})
    reader.ok("patch", f"team-note-files/{started['asset_id']}/")
    return started["asset_id"]


@pytest.fixture
def deal(mia, make_deal):
    """Mia's deal."""
    return make_deal(mia)


@pytest.fixture
def write(deal):
    def note(reader, html="<p>Hello</p>", path=f"deals/{deal['id']}/notes/", **data):
        return reader.ok("post", path, {"html": html, **data})

    return note


class TestNotes:
    def test_writing_one(self, mia, deal, write):
        row = write(mia, "<p>They like <strong>blue</strong></p>")
        assert row["kind"] == "note" and row["by"]["id"] == str(mia.user.id)
        assert row["note"] == {
            **{"id": row["id"], "html": "<p>They like <strong>blue</strong></p>", "files": [], "is_edited": False},
            **{"can_edit": True, "can_delete": True, "deal": {"id": deal["id"], "name": "New website"}},
        }
        note = TeamNote.objects.get()
        assert (note.text, note.author, note.client_id) == ("They like blue", mia.user, Deal.objects.get().client_id)

    def test_scripts_and_pictures_are_dropped(self, mia, write):
        html = (
            '<p onclick="x()">Hi</p><script>alert(1)</script><img src="http://spy.example/x.png">'
            '<image-component src="abc"></image-component><a href="javascript:alert(1)">there</a>'
        )
        saved = write(mia, html)["note"]["html"]
        assert "Hi" in saved and "there" in saved
        for bad in ("onclick", "script", "img", "image-component", "spy"):
            assert bad not in saved

    def test_empty(self, mia, deal):
        path = f"deals/{deal['id']}/notes/"
        for html in ("", "<p></p>", "<p>  </p>", '<img src="x">', None):
            assert mia.refused("post", path, {"html": html}) == ("Write something first.", "html")
        assert mia.refused("post", path, {"html": f"<p>{'a' * 60001}</p>"}) == (
            "This note is too long. Split it in two, or add it as a file.",
            "html",
        )
        assert mia.ok("post", path, {"html": "", "file_ids": [upload(mia)]})["note"]["files"]

    def test_only_my_own_note_changes(self, admin, mia, noor, deal, write):
        DealMember.objects.create(deal_id=deal["id"], user=noor.user)
        row = write(noor)
        for reader in (admin, mia):
            assert reader.call("patch", f"team-notes/{row['id']}/", {"html": "<p>No</p>"}).status_code == 403
        assert mia.call("delete", f"team-notes/{row['id']}/").status_code == 403
        changed = noor.ok("patch", f"team-notes/{row['id']}/", {"html": "<p>Better</p>"})
        assert (changed["note"]["html"], changed["note"]["is_edited"]) == ("<p>Better</p>", True)
        shown = admin.ok("get", f"deals/{deal['id']}/timeline/")["results"][0]["note"]
        assert (shown["can_edit"], shown["can_delete"]) == (False, True)
        assert admin.call("delete", f"team-notes/{row['id']}/").status_code == 204
        assert not TeamNote.objects.exists()

    def test_who(self, admin, noor, no_money, person, other_ws, deal, bakery, write):
        everything = person(money="all")
        row = write(admin)
        guest = person(role=5)
        turn_on(other_ws, "sales", "clients")
        olga = Reader(other_ws.owner, base="/api/workspaces/southside")
        for reader, status in ((noor, 404), (no_money, 404), (everything, 404), (olga, 404), (guest, 403)):
            for method, path in (
                ("post", f"deals/{deal['id']}/notes/"),
                ("get", f"deals/{deal['id']}/timeline/"),
                ("patch", f"team-notes/{row['id']}/"),
                ("delete", f"team-notes/{row['id']}/"),
            ):
                assert reader.call(method, path, {"html": "<p>x</p>"}).status_code == status, (method, path)
        for reader, status in ((no_money, 403), (olga, 404), (guest, 403)):
            assert reader.call("post", f"clients/{bakery.id}/notes/", {"html": "<p>x</p>"}).status_code == status
            assert reader.call("get", f"clients/{bakery.id}/timeline/").status_code == status
        assert TeamNote.objects.count() == 1

    def test_someone_who_lost_access_cant_change_their_note(self, mia, noor, deal, write):
        member = DealMember.objects.create(deal_id=deal["id"], user=noor.user)
        row = write(noor)
        member.delete()
        for method in ("patch", "delete"):
            assert noor.call(method, f"team-notes/{row['id']}/", {"html": "<p>x</p>"}).status_code == 404

    def test_modules(self, ws, admin, bakery, deal, write):
        about_deal, about_client = write(admin), write(admin, path=f"clients/{bakery.id}/notes/")
        turn_off(ws, "sales")
        assert admin.call("patch", f"team-notes/{about_deal['id']}/", {"html": "<p>x</p>"}).status_code == 404
        assert admin.ok("get", f"clients/{bakery.id}/timeline/")["results"][0]["id"] == about_client["id"]
        turn_off(ws, "clients")
        assert admin.call("patch", f"team-notes/{about_client['id']}/", {"html": "<p>x</p>"}).status_code == 404
        assert admin.call("post", "team-note-files/", {"name": "a", "type": "x", "size": 1}).status_code == 404


class TestMentions:
    def test_someone_who_cant_see_it(self, mia, noor, no_money, deal):
        path = f"deals/{deal['id']}/notes/"
        response = mia.call("post", path, {"html": f"<p>{tag(noor.user)}</p>"})
        assert (response.status_code, response.data) == (
            409,
            {
                "code": "cant_see",
                "error": "Noor Diaz can't open this deal.",
                "people": [{"id": str(noor.user.id), "name": "Noor Diaz", "can_be_added": True}],
            },
        )
        both = mia.call("post", path, {"html": f"<p>{tag(noor.user)} {tag(no_money.user)}</p>"}).data
        assert both["error"] == "Nina Diaz and Noor Diaz can't open this deal."
        assert [(row["name"], row["can_be_added"]) for row in both["people"]] == [
            ("Nina Diaz", False),
            ("Noor Diaz", True),
        ]
        assert not TeamNote.objects.exists() and not DealMember.objects.exists()

    def test_adding_them(self, mia, noor, deal, write):
        write(mia, f"<p>{tag(noor.user)}</p>", add_ids=[str(noor.user.id)])
        assert [row["name"] for row in noor.ok("get", f"deals/{deal['id']}/")["people"]] == ["Noor Diaz"]
        [told] = Notification.objects.filter(title="team_notes.notify.mention")
        assert told.receiver == noor.user
        assert told.data["params"] == {"actor": "Mia Diaz", "record": "New website"}
        assert told.data["url"] == f"/northside/deals/{deal['id']}"

    def test_nobody_hears_about_a_note_they_cant_open(self, mia, noor, write):
        write(mia, f"<p>{tag(noor.user)}</p>", add_ids=[])
        assert not Notification.objects.exists() and not DealMember.objects.exists()

    def test_only_who_may_add_people(self, mia, noor, person, web, deal):
        added = person(money="own", projects=[web], name="Ada")
        DealMember.objects.create(deal_id=deal["id"], user=added.user)
        data = {"html": f"<p>{tag(noor.user)}</p>"}
        path = f"deals/{deal['id']}/notes/"
        assert added.call("post", path, data).data["people"][0]["can_be_added"] is False
        assert added.call("post", path, {**data, "add_ids": [str(noor.user.id)]}).status_code == 403
        assert not TeamNote.objects.exists()

    def test_added_without_money(self, mia, no_money, deal):
        data = {"html": f"<p>{tag(no_money.user)}</p>", "add_ids": [str(no_money.user.id)]}
        assert mia.refused("post", f"deals/{deal['id']}/notes/", data) == (
            "Nina Diaz can't see amounts yet. An admin can change that on the Members page.",
            "add_ids",
        )

    def test_editing_doesnt_tell_people_again(self, mia, admin, person, write):
        second = person(role=20, name="Bo")
        row = write(mia, f"<p>{tag(admin.user)}</p>")
        assert Notification.objects.count() == 1
        mia.ok("patch", f"team-notes/{row['id']}/", {"html": f"<p>Now {tag(admin.user)} {tag(second.user)}</p>"})
        assert [row.receiver for row in Notification.objects.order_by("created_at")] == [admin.user, second.user]

    def test_people_from_elsewhere_are_nobody(self, mia, other_ws, write):
        write(mia, f"<p>Hi {tag(other_ws.owner)} {tag(SimpleNamespace(id='nonsense'))}</p>")
        assert not Notification.objects.exists()

    def test_on_a_client(self, admin, mia, no_money, bakery):
        path = f"clients/{bakery.id}/notes/"
        response = admin.call("post", path, {"html": f"<p>{tag(no_money.user)}</p>"})
        assert response.data == {
            "code": "cant_see",
            "error": "Nina Diaz can't open the notes about this client.",
            "people": [{"id": str(no_money.user.id), "name": "Nina Diaz", "can_be_added": False}],
        }
        admin.ok("post", path, {"html": f"<p>{tag(mia.user)}</p>"})
        assert Notification.objects.get().receiver == mia.user


class TestFiles:
    def test_a_file(self, mia, storage, write):
        file_id = upload(mia)
        [file] = write(mia, file_ids=[file_id])["note"]["files"]
        assert file == {"id": file_id, "name": "brief.pdf", "size": 4821}
        response = mia.call("get", f"team-note-files/{file_id}/")
        assert (response.status_code, response["Location"]) == (302, "http://storage/file")
        assert storage.generate_presigned_url.call_args.kwargs["expiration"] == 300

    def test_note_files_are_closed(self, admin, mia, no_money, noor, person, bakery, ws, write):
        file_id = upload(mia)
        write(mia, file_ids=[file_id])
        guest, cleo = person(role=5), UserFactory()
        ClientContact.objects.create(
            workspace=ws,
            company=bakery,
            email=cleo.email,
            user=cleo,
            invited_at=timezone.now(),
            joined_at=timezone.now(),
        )
        for reader in (admin, mia, no_money, guest, Reader(cleo)):
            assert reader.get(f"/api/assets/v2/workspaces/northside/{file_id}/").status_code in (403, 404)
            assert reader.get(f"/api/assets/v2/workspaces/northside/download/{file_id}/").status_code in (403, 404)
        portal = APIClient()
        portal.force_authenticate(user=cleo)
        assert portal.get(f"/api/portal/northside/files/{file_id}/").status_code == 404
        for reader, status in ((no_money, 404), (noor, 404), (guest, 403), (Reader(cleo), 403), (admin, 302)):
            assert reader.call("get", f"team-note-files/{file_id}/").status_code == status

    def test_a_file_without_a_note_is_mine(self, admin, mia):
        file_id = upload(mia)
        assert mia.call("get", f"team-note-files/{file_id}/").status_code == 302
        assert admin.call("get", f"team-note-files/{file_id}/").status_code == 404

    def test_someone_elses_file(self, admin, mia, noor, deal, web, ws, write):
        path = f"deals/{deal['id']}/notes/"
        mine = upload(mia)
        write(mia, file_ids=[mine])
        unfinished = mia.ok("post", "team-note-files/", {"name": "a.pdf", "type": "application/pdf", "size": 5})
        other = FileAsset.objects.create(
            workspace=ws, attributes={}, asset="x", size=1, is_uploaded=True, entity_type="ISSUE_ATTACHMENT"
        )
        FileAsset.objects.filter(pk=other.pk).update(created_by=mia.user)
        for file_id in (upload(noor), mine, unfinished["asset_id"], str(other.id)):
            assert mia.refused("post", path, {"html": "<p>x</p>", "file_ids": [file_id]}) == (
                "We couldn't find one of these files. Upload it again.",
                "file_ids",
            )
        assert noor.call("patch", f"team-note-files/{unfinished['asset_id']}/").status_code == 404

    def test_changing_the_files(self, mia, write):
        first, second = upload(mia, "a.pdf"), upload(mia, "b.pdf")
        row = write(mia, file_ids=[first])
        changed = mia.ok("patch", f"team-notes/{row['id']}/", {"file_ids": [second]})
        assert [file["name"] for file in changed["note"]["files"]] == ["b.pdf"]
        assert changed["note"]["html"] == "<p>Hello</p>"
        assert mia.call("get", f"team-note-files/{first}/").status_code == 404
        kept = mia.ok("patch", f"team-notes/{row['id']}/", {"html": "<p>New</p>"})
        assert [file["name"] for file in kept["note"]["files"]] == ["b.pdf"]

    def test_deleting_a_note_closes_its_files(self, admin, mia, write):
        file_id = upload(mia)
        row = write(mia, file_ids=[file_id])
        mia.call("delete", f"team-notes/{row['id']}/")
        for reader in (mia, admin):
            assert reader.call("get", f"team-note-files/{file_id}/").status_code == 404
        assert FileAsset.all_objects.get(pk=file_id).is_deleted

    def test_what_can_be_uploaded(self, mia, no_money):
        file = {"name": "a.pdf", "type": "application/pdf", "size": 5}
        assert no_money.call("post", "team-note-files/", file).status_code == 403
        assert mia.refused("post", "team-note-files/", {**file, "type": "x/y"})[0] == (
            "This type of file can't be uploaded."
        )
        for size in (0, -5, "big", 10**12):
            assert mia.call("post", "team-note-files/", {**file, "size": size}).status_code == 400


def kinds(reader, path, **params):
    query = "&".join(f"{key}={value}" for key, value in params.items())
    answer = reader.ok("get", f"{path}/timeline/" + (f"?{query}" if query else ""))
    return [(row["kind"], row.get("verb")) for row in answer["results"]], answer["total"]


class TestTimeline:
    def test_one_list_newest_first(self, admin, mia, deal, write):
        stages = admin.ok("get", "deal-stages/")["stages"]
        path = f"deals/{deal['id']}"
        first = write(mia, "<p>First</p>")
        mia.ok("post", f"{path}/move/", {"stage_id": stages[1]["id"]})
        mia.ok("post", f"budgets/{deal['budget_id']}/lines/", {"lines": [{"name": "Design", "price": "9"}]})
        second = write(mia, "<p>Second</p>")
        found = mia.ok("get", f"{path}/timeline/")["results"]
        assert [(row["kind"], row.get("verb")) for row in found][:4] == [
            ("note", None),
            ("event", "updated"),
            ("move", None),
            ("note", None),
        ]
        assert (found[0]["id"], found[3]["id"]) == (second["id"], first["id"])
        assert found[1]["record_type"] == "budget" and found[1]["changes"]
        assert (found[2]["from"], found[2]["to"]) == ({"key": "new", "name": ""}, {"key": "talking", "name": ""})
        assert ("event", "created") in [(row["kind"], row.get("verb")) for row in found]
        everything, total = kinds(mia, path)
        assert total == len(everything)
        assert kinds(mia, path, limit=2, offset=2) == (everything[2:4], total)
        assert kinds(mia, path, kind="note") == ([("note", None)] * 2, 2)

    def test_winning_is_one_row(self, mia, deal):
        mia.ok("post", f"deals/{deal['id']}/win/", {"start": None})
        rows = mia.ok("get", f"deals/{deal['id']}/timeline/")["results"]
        about_deal = [row for row in rows if row["kind"] == "move" or row["record_type"] == "deal"]
        assert [(row["kind"], row.get("to", {}).get("key")) for row in about_deal] == [("move", "won"), ("event", None)]
        # Its budget is agreed or offered again along with it, and the moves say so already
        mia.ok("post", f"deals/{deal['id']}/reopen/", {})
        rows = mia.ok("get", f"deals/{deal['id']}/timeline/")
        assert [row["kind"] for row in rows["results"]] == ["move", "move", "event"]
        assert rows["total"] == 3

    def test_a_budget_that_is_finished_is_in_it(self, mia, deal):
        mia.ok("post", f"deals/{deal['id']}/win/", {"start": None})
        mia.ok("patch", f"budgets/{deal['budget_id']}/", {"state": "finished"})
        newest = mia.ok("get", f"deals/{deal['id']}/timeline/")["results"][0]
        # The day it finished comes along, and the screen only words the state
        changes = {row["field"]: (row["old"], row["new"]) for row in newest["changes"]}
        assert (changes.pop("state"), set(changes)) == (("active", "finished"), {"finished_on"})

    def test_the_client_shows_only_deals_i_can_open(self, admin, mia, noor, bakery, make_deal):
        hidden = make_deal(admin, bakery, name="Secret pitch")
        admin.ok("post", f"deals/{hidden['id']}/notes/", {"html": "<p>Hidden words</p>"})
        admin.ok("post", f"clients/{bakery.id}/notes/", {"html": "<p>For all</p>"})
        path = f"clients/{bakery.id}/timeline/"
        whole, part = admin.ok("get", path), mia.ok("get", path)
        assert "Secret pitch" in str(whole["results"]) and "Hidden words" in str(whole["results"])
        assert [row["note"]["html"] for row in part["results"]] == ["<p>For all</p>"] and part["total"] == 1

    def test_two_clients(self, admin, make_client, make_deal, bakery):
        mill = make_client("Mill")
        make_deal(admin, mill, name="Mill site")
        admin.ok("post", f"clients/{mill.id}/notes/", {"html": "<p>Mill words</p>"})
        contact = admin.ok("post", "contacts/", {"name": "Ann", "email": "ann@example.com", "company_id": str(mill.id)})
        assert admin.ok("get", f"clients/{bakery.id}/timeline/") == {"results": [], "total": 0}
        rows = admin.ok("get", f"clients/{mill.id}/timeline/")["results"]
        assert {row["record_type"] for row in rows if row["kind"] == "event"} == {"client_contact", "deal"}
        assert contact["id"] in [row.get("record_id") for row in rows]

    def test_amounts_only_for_who_sees_them(self, admin, mia, web, bakery):
        """Mia is on the project, so she opens the budget, and sees its hours only."""
        budget = admin.make_budget([{"name": "Design", "quantity": "4", "price": "77"}], project_id=str(web.id))
        line = budget["lines"][0]
        admin.ok("patch", f"budgets/{budget['id']}/lines/{line['id']}/", {"price": "88", "version": line["version"]})
        path = f"clients/{bakery.id}/timeline/"
        assert "88" in str([row["changes"] for row in admin.ok("get", path)["results"]])
        seen = mia.ok("get", path)["results"]
        assert {row["record_type"] for row in seen} == {"budget"}
        assert "88" not in str([row["changes"] for row in seen])

    def test_a_won_deal_keeps_its_prices_from_people_who_see_none(self, admin, mia, noor, deal, web, bakery):
        """Noor was added to the deal. What its budget says after the win is for its owner and admins."""
        DealMember.objects.create(deal_id=deal["id"], user=noor.user)
        path = f"budgets/{deal['budget_id']}/lines/"
        line = mia.ok("post", path, {"lines": [{"name": "Design", "price": "9"}]})["lines"][0]
        mia.ok("patch", f"{path}{line['id']}/", {"price": "77", "version": line["version"]})
        assert "77" in str(noor.ok("get", f"deals/{deal['id']}/timeline/"))
        mia.ok("post", f"deals/{deal['id']}/win/", {"start": None})
        rows = noor.ok("get", f"deals/{deal['id']}/timeline/")["results"]
        assert "77" not in str([row["changes"] for row in rows if row["kind"] == "event"])

    def test_queries_stay_flat(self, admin, mia, deal, bakery, write):
        def count(path):
            with CaptureQueriesContext(
                connection,
            ) as queries:
                admin.ok("get", path)
            return len(queries)

        paths = (f"deals/{deal['id']}/timeline/?limit=100", f"clients/{bakery.id}/timeline/?limit=100")
        stages = admin.ok("get", "deal-stages/")["stages"]

        def fill(times):
            for turn in range(times):
                write(mia)
                mia.ok("post", f"deals/{deal['id']}/move/", {"stage_id": stages[turn % 2 + 1]["id"]})

        fill(3)
        few = [count(path) for path in paths]
        fill(20)
        assert [count(path) for path in paths] == few
        assert max(few) < 30


class TestPeople:
    def test_adding_and_removing(self, admin, mia, noor, deal):
        path = f"deals/{deal['id']}/people/"
        ids = [str(admin.user.id), str(noor.user.id)]
        assert {row["id"] for row in mia.ok("put", path, {"user_ids": ids})["people"]} == set(ids)
        noor.ok("get", f"deals/{deal['id']}/")
        assert mia.ok("put", path, {"user_ids": [ids[0]]})["people"][0]["id"] == ids[0]
        assert noor.call("get", f"deals/{deal['id']}/").status_code == 404
        rows = RecordActivity.objects.filter(field="people").order_by("created_at")
        assert [[row["name"] for row in change.new_value] for change in rows] == [
            sorted(["Noor Diaz", *(row["name"] for row in rows[1].new_value)]),
            [row["name"] for row in rows[1].new_value],
        ]

    def test_who(self, mia, noor, person, web, deal):
        added = person(money="own", projects=[web], name="Ada")
        path, data = f"deals/{deal['id']}/people/", {"user_ids": [str(noor.user.id)]}
        assert noor.call("put", path, data).status_code == 404
        mia.ok("put", path, {"user_ids": [str(added.user.id)]})
        assert added.call("put", path, data).status_code == 403

    def test_refusals(self, mia, no_money, other_ws, deal):
        path = f"deals/{deal['id']}/people/"
        assert mia.refused("put", path, {"user_ids": [str(no_money.user.id)]})[1] == "user_ids"
        assert mia.refused("put", path, {"user_ids": [str(other_ws.owner.id)]}) == (
            "Pick someone from the team.",
            "user_ids",
        )
        for data in ({}, {"user_ids": None}, {"user_ids": ["x"]}):
            assert mia.refused("put", path, data)[1] == "user_ids"
        assert not DealMember.objects.exists()

    def test_twice_and_the_owner(self, mia, noor, deal):
        ids = [str(noor.user.id)] * 2 + [str(mia.user.id)]
        assert [row["name"] for row in mia.ok("put", f"deals/{deal['id']}/people/", {"user_ids": ids})["people"]] == [
            "Noor Diaz"
        ]


@pytest.mark.django_db(transaction=True)
class TestAtTheSameMoment:
    def test_one_file_for_two_notes(self, mia, deal):
        file_id = upload(mia)
        path = f"deals/{deal['id']}/notes/"

        def save():
            return mia.call("post", path, {"html": "<p>x</p>", "file_ids": [file_id]}).status_code

        assert sorted(while_open(save, save)) == [201, 400]
        assert TeamNote.objects.count() == 1
