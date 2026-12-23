# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Nobody learns why someone is away, except the person, whoever decides for them, and admins."""

import json
from datetime import timedelta
from unittest.mock import patch
from uuid import uuid4

import pytest
from django.core import mail
from rest_framework.test import APIClient

from plane.app.urls.time_off import urlpatterns
from plane.bgtasks.event_task import publish_event
from plane.bgtasks.notify_task import send_record_emails
from plane.bgtasks.webhook_task import webhook_send_task
from plane.db.models import (
    Approval,
    ApprovalStandIn,
    ClientCompany,
    ClientContact,
    FileAsset,
    Issue,
    IssueAssignee,
    Notification,
    Project,
    State,
    TimeOff,
    TimeOffAllowance,
    TimeOffKind,
    Webhook,
)
from plane.tests.factories import UserFactory, WorkspaceMemberFactory
from plane.tests.team import BASE, OTHER, client_for, member_of, while_open
from plane.tests.time_off import TODAY, URL, january
from plane.utils.modules import turn_off, turn_on
from plane.utils.time_off.kinds import set_up

pytestmark = [pytest.mark.contract, pytest.mark.django_db]

REQUESTS = f"{URL}requests/"
PDF = {"name": "CANARY-FILE.pdf", "type": "application/pdf", "size": 48211}
LINK = "https://files.example/link"


@pytest.fixture(autouse=True)
def storage():
    """In place of the real file storage."""
    with patch("plane.app.views.time_off.files.S3Storage") as storage:
        storage.return_value.generate_presigned_post.return_value = {"url": "https://files.example"}
        storage.return_value.generate_presigned_url.return_value = LINK
        yield storage


@pytest.fixture
def lena(off, person):
    return person("Lena Berg")


@pytest.fixture
def marco(person, lena, project):
    return person("Marco Ruiz", manager=lena, projects=[project])


@pytest.fixture
def nora(off, person):
    """A colleague."""
    return person("Nora Lind")


@pytest.fixture
def upload():
    """Add a file to a request, start to end."""

    def run(user, row_id, **fields):
        client, address = client_for(user), f"{REQUESTS}{row_id}/file/"
        started = client.post(address, {**PDF, **fields}, format="json")
        if started.status_code != 201:
            return started
        return client.patch(address, {"asset_id": started.data["asset_id"]}, format="json")

    return run


@pytest.fixture
def clients(ws):
    """Contacts of two client companies."""

    def add(name):
        user = UserFactory(first_name=name)
        company = ClientCompany.objects.create(workspace=ws, name=f"{name} Ltd")
        ClientContact.objects.create(company=company, name=name, email=user.email, user=user)
        return user

    return [add("Cleo Acme"), add("Bill Bolt")]


# Every method and address, and what each role gets: admin, manager, person, colleague
ROLES = ("admin", "manager", "person", "colleague")
TABLE = {
    ("get", "settings"): (200, 403, 403, 403),
    ("patch", "settings"): (200, 403, 403, 403),
    ("get", "kinds"): (200, 200, 200, 200),
    ("post", "kinds"): (400, 403, 403, 403),
    ("patch", "kind"): (200, 403, 403, 403),
    ("delete", "kind"): (400, 403, 403, 403),
    ("get", "allowances"): (200, 200, 200, 200),
    ("get", "allowances?scope=team"): (200, 403, 403, 403),
    ("patch", "allowances"): (400, 403, 403, 403),
    ("get", "share"): (400, 403, 403, 403),
    ("get", "requests"): (200, 200, 200, 200),
    ("post", "requests"): (400, 400, 400, 400),
    ("get", "preview"): (400, 400, 400, 400),
    ("get", "request"): (200, 200, 200, 404),
    ("patch", "request"): (403, 403, 200, 404),
    ("post", "withdraw"): (403, 403, 200, 404),
    ("post", "cancel"): (409, 403, 409, 404),
    ("get", "file"): (302, 302, 302, 404),
    ("post", "file"): (400, 403, 400, 404),
    ("patch", "file"): (404, 403, 404, 404),
    ("delete", "file"): (200, 403, 200, 404),
    ("get", "away"): (200, 200, 200, 200),
    ("get", "sick"): (200, 200, 200, 200),
    ("post", "sick"): (201, 201, 201, 201),
    ("patch", "sick"): (400, 400, 400, 400),
}


def takes_id(name):
    return name in ("kind", "request", "withdraw", "cancel", "file")


def address_of(name, row, base=BASE):
    """The address of an endpoint by the last part of its name, filled in for one request."""
    name, _, query = name.partition("?")
    [pattern] = [one for one in urlpatterns if one.name == f"time-off-{name}"]
    pk = row.kind_id if name == "kind" else row.id
    path = str(pattern.pattern).replace("<str:slug>", base.rsplit("/", 1)[1]).replace("<uuid:pk>", str(pk))
    return f"/api/{path}{'?' if query else ''}{query}"


def test_the_table_has_every_endpoint():
    """A new endpoint has to say who may use it."""
    known = {(method, name.partition("?")[0]) for method, name in TABLE}
    for pattern in urlpatterns:
        for method in ("get", "post", "patch", "put", "delete"):
            if hasattr(pattern.callback.view_class, method):
                assert (method, pattern.name.removeprefix("time-off-")) in known


@pytest.fixture
def asked(marco, kind, upload):
    """Marco asked for a week and added a file."""
    data = {"kind_id": str(kind("holiday").id), "first_day": "2027-01-04", "last_day": "2027-01-08"}
    row_id = client_for(marco).post(REQUESTS, data, format="json").data["id"]
    assert upload(marco, row_id).status_code == 200
    return TimeOff.objects.get(pk=row_id)


@pytest.mark.parametrize("method, name", TABLE)
def test_every_endpoint_and_role(ws, lena, marco, nora, asked, method, name):
    users = {"admin": ws.owner, "manager": lena, "person": marco, "colleague": nora}
    # The person last, since a yes to them changes the request
    for role in ("colleague", "manager", "admin", "person"):
        if (method, name, role) == ("delete", "file", "person"):
            asked.refresh_from_db()
            asked.file = FileAsset.objects.create(attributes=PDF, size=1, workspace=ws, entity_type="PRIVATE_TIME_OFF")
            asked.save()
        response = getattr(client_for(users[role]), method)(address_of(name, asked), {}, format="json")
        assert response.status_code == TABLE[method, name][ROLES.index(role)], (role, response.data)


@pytest.mark.parametrize("method, name", TABLE)
def test_guests_clients_and_strangers_get_403(other_ws, person, clients, asked, method, name):
    for user in (person("Gina Wolf", role=5), *clients, other_ws.owner):
        assert getattr(client_for(user), method)(address_of(name, asked), {}, format="json").status_code == 403
    assert getattr(APIClient(), method)(address_of(name, asked), {}, format="json").status_code == 401


@pytest.mark.parametrize("method, name", [key for key in TABLE if takes_id(key[1])])
def test_ids_of_another_workspace_are_404(other_ws, clock, asked, method, name):
    """An admin there asks with the id of a request here."""
    turn_on(other_ws, "time_off")
    set_up(other_ws)
    response = getattr(client_for(other_ws.owner), method)(address_of(name, asked, OTHER), {}, format="json")
    assert response.status_code == 404


@pytest.mark.parametrize("method, name", TABLE)
def test_module_off_is_404_everywhere(ws, admin, asked, method, name):
    turn_off(ws, "time_off")
    assert getattr(admin, method)(address_of(name, asked), {}, format="json").status_code == 404


def test_turning_it_on_again_brings_all_back(ws, marco, lena, asked):
    before = client_for(marco).get(f"{REQUESTS}{asked.id}/").data
    turn_off(ws, "time_off")
    assert client_for(lena).get(f"{BASE}/approvals/").data["total"] == 0
    turn_on(ws, "time_off")
    assert client_for(marco).get(f"{REQUESTS}{asked.id}/").data == before
    assert client_for(lena).get(f"{BASE}/approvals/").data["total"] == 1


def text_of(response):
    return json.dumps(getattr(response, "data", None), default=str)


class TestReasons:
    """Canaries in everything private. None may reach a colleague."""

    @pytest.fixture
    def sent(self, monkeypatch):
        """Emails, events and webhooks go out as they would."""
        events, hooks = [], []

        def deliver(event):
            events.append(event)
            publish_event(event)

        monkeypatch.setattr(send_record_emails, "delay", send_record_emails)
        monkeypatch.setattr(publish_event, "delay", deliver)
        monkeypatch.setattr(webhook_send_task, "delay", lambda **kwargs: hooks.append(kwargs))
        return events, hooks

    def test_a_colleague_never_reads_a_canary(
        self, ws, lena, marco, nora, person, project, kind, upload, sent, django_capture_on_commit_callbacks
    ):
        lead = person("Lea Lead", projects=[project])
        Project.objects.filter(pk=project.pk).update(project_lead=lead)
        state = State.objects.create(name="Todo", project=project, group="started", color="#000")
        for day in (TODAY, january(6)):
            item = Issue.objects.create(name="Homepage", project=project, state=state, target_date=day)
            IssueAssignee.objects.create(issue=item, assignee=marco, project=project)
        Webhook.objects.create(workspace=ws, url="https://hooks.example/1", records=["*"])
        kind("holiday", name="CANARY-KIND")
        client = client_for(marco)
        with django_capture_on_commit_callbacks(execute=True):
            sick = client.post(f"{URL}sick/").data["id"]
            client.patch(f"{URL}sick/", {"last_day": "2026-12-24"}, format="json")
            data = {
                "kind_id": str(kind("holiday").id),
                "first_day": "2027-01-04",
                "last_day": "2027-01-08",
                "note": "CANARY-NOTE",
            }
            holiday = client.post(REQUESTS, data, format="json").data["id"]
            for row_id in (sick, holiday):
                assert upload(marco, row_id).status_code == 200
            answer = {
                "ids": [str(Approval.objects.get(record_id=holiday).id)],
                "state": "approved",
                "note": "CANARY-ANSWER",
            }
            assert client_for(lena).post(f"{BASE}/approvals/decide/", answer, format="json").status_code == 200
            client.post(f"{REQUESTS}{holiday}/cancel/")

        # The names of the kinds are for everyone who can ask for time off
        seen, own = [], []
        for user in (nora, lead):
            reader = client_for(user)
            for method, name in TABLE:
                if method == "get":
                    for row_id in (sick, holiday):
                        answer = text_of(reader.get(address_of(name, TimeOff.objects.get(pk=row_id))))
                        (own if name in ("kinds", "allowances") else seen).append(answer)
            seen.append(text_of(reader.get(f"{URL}away/?first=2026-12-01&last=2027-01-31")))
            for row_id in (sick, holiday):
                history = reader.get(f"{BASE}/activity/time_off/{row_id}/")
                assert history.status_code == 404
            seen.append(text_of(reader.get(f"{BASE}/approvals/?scope=mine")))
            seen.extend(json.dumps(row.data) for row in Notification.objects.filter(receiver=user))
            seen.extend(
                f"{message.subject} {message.body} {message.alternatives}"
                for message in mail.outbox
                if message.to == [user.email]
            )
        events, hooks = sent
        assert events and hooks and any(message.to == [lead.email] for message in mail.outbox)
        assert Notification.objects.filter(receiver=lead).count() == 2
        seen.extend(json.dumps(row, default=str) for row in (*events, *hooks))
        everything = "\n".join(seen)
        assert "Marco Ruiz" in everything
        assert "CANARY" not in everything and "sick" not in everything.lower()
        for canary in ("CANARY-NOTE", "CANARY-FILE", "CANARY-ANSWER"):
            assert canary not in "\n".join(own)

    def test_the_history_is_for_deciders(self, ws, lena, marco, nora, clients, asked):
        address = f"{BASE}/activity/time_off/{asked.id}/"
        for user, expected in ((ws.owner, 200), (lena, 200), (marco, 200), (nora, 404)):
            assert client_for(user).get(address).status_code == expected
        for user in clients:
            assert client_for(user).get(address).status_code in (403, 404)

    def test_a_former_manager_loses_access_at_once(self, ws, lena, marco, person, asked):
        client, approval = client_for(lena), Approval.objects.get()
        assert client.get(f"{REQUESTS}{asked.id}/").status_code == 200
        member = member_of(ws, marco)
        member.manager = person("Ivo Kern")
        member.save()
        assert client.get(f"{REQUESTS}{asked.id}/").status_code == 404
        assert client.get(f"{REQUESTS}{asked.id}/file/").status_code == 404
        assert client.get(f"{BASE}/activity/time_off/{asked.id}/").status_code == 404
        assert client.get(f"{REQUESTS}?scope=team").data["results"] == []
        assert client.get(f"{URL}away/?first=2027-01-01&last=2027-01-31").data["people"] == []
        answer = client.post(
            f"{BASE}/approvals/decide/", {"ids": [str(approval.id)], "state": "approved"}, format="json"
        )
        assert answer.status_code == 403

    def test_a_stand_in_has_it_only_on_those_days(self, ws, lena, nora, asked, clock):
        days = {"first_day": TODAY + timedelta(days=1), "last_day": TODAY + timedelta(days=1)}
        ApprovalStandIn.objects.create(workspace=ws, person=lena, stand_in=nora, **days)
        for day, expected in ((23, 404), (24, 200), (25, 404)):
            clock(2026, 12, day, 12)
            assert client_for(nora).get(f"{REQUESTS}{asked.id}/").status_code == expected

    def test_a_stand_in_only_gets_what_waits(self, ws, person, lena, marco, nora, time_off, upload, asked):
        """They answer for the manager or an admin. The history and the files aren't theirs."""
        ivo = person("Ivo Kern")
        for away in (lena, ws.owner):
            ApprovalStandIn.objects.create(workspace=ws, person=away, stand_in=nora, first_day=TODAY, last_day=TODAY)
        client = client_for(nora)
        for user in (marco, ivo):
            sick = time_off(user, january(11), january(12), preset="sick", note="CANARY-NOTE")
            assert upload(user, sick.id).status_code == 200
            for address in (
                f"{REQUESTS}{sick.id}/",
                f"{REQUESTS}{sick.id}/file/",
                f"{BASE}/activity/time_off/{sick.id}/",
            ):
                assert client.get(address).status_code == 404
        team = client.get(f"{REQUESTS}?scope=team").data
        assert (team["is_decider"], [row["id"] for row in team["results"]]) == (True, [str(asked.id)])
        waits = client.get(f"{REQUESTS}{asked.id}/").data
        assert waits["can"]["decide"] is True and waits["file"] is None
        assert client.get(f"{REQUESTS}{asked.id}/file/").status_code == 404
        people = client.get(f"{URL}away/?first=2027-01-01&last=2027-01-31").data["people"]
        assert [row.get("request_id") for row in people] == [str(asked.id), None, None]
        assert "CANARY" not in text_of(client.get(f"{REQUESTS}?scope=team")) + json.dumps(people, default=str)
        # The manager and the admin keep all of it, also while they're away
        for user in (lena, ws.owner):
            assert client_for(user).get(f"{REQUESTS}?scope=team&person={marco.id}").data["total"] == 2
            assert client_for(user).get(f"{REQUESTS}{asked.id}/file/").status_code == 302

    def test_a_stand_in_hears_away_and_not_sick(self, ws, lena, marco, nora):
        ApprovalStandIn.objects.create(workspace=ws, person=lena, stand_in=nora, first_day=TODAY, last_day=TODAY)
        row_id = client_for(marco).post(f"{URL}sick/").data["id"]
        [message] = Notification.objects.filter(receiver=nora)
        assert (message.data["text_key"], message.data["url"]) == (
            "time_off.notify.away_today",
            "/northside/time-off/",
        )
        assert row_id not in str(message.data)

    def test_a_guest_of_the_team_reads_nothing_anymore(self, ws, marco, asked):
        """Someone whose role changed to guest."""
        member = member_of(ws, marco)
        member.role = 5
        member.save()
        assert client_for(marco).get(f"{REQUESTS}{asked.id}/").status_code == 403
        assert client_for(marco).get(f"{BASE}/activity/time_off/{asked.id}/").status_code in (403, 404)


class TestFiles:
    def test_upload_open_and_replace(self, marco, asked, upload, storage):
        client, address = client_for(marco), f"{REQUESTS}{asked.id}/file/"
        assert client.get(f"{REQUESTS}{asked.id}/").data["file"] == {"name": "CANARY-FILE.pdf", "size": 48211}
        response = client.get(address)
        assert (response.status_code, response.url) == (302, LINK)
        link = storage.return_value.generate_presigned_url.call_args.kwargs
        assert (link["disposition"], link["expiration"]) == ("attachment", 300)
        asked.refresh_from_db()
        first = asked.file_id
        assert upload(marco, asked.id, name="new.pdf").data["file"]["name"] == "new.pdf"
        assert FileAsset.all_objects.get(pk=first).is_deleted is True
        assert client.delete(address).data["file"] is None
        assert client.get(address).status_code == 404 == client.delete(address).status_code

    def test_a_file_that_is_not_finished_is_not_there(self, marco, time_off):
        row = time_off(marco, january(4), january(5))
        client = client_for(marco)
        client.post(f"{REQUESTS}{row.id}/file/", PDF, format="json")
        assert client.get(f"{REQUESTS}{row.id}/").data["file"] is None
        assert client.get(f"{REQUESTS}{row.id}/file/").status_code == 404

    @pytest.mark.django_db(transaction=True)
    def test_changing_the_days_at_the_same_moment_keeps_the_file(self, marco, kind, upload):
        client = client_for(marco)
        data = {"kind_id": str(kind("holiday").id), "first_day": "2027-01-04", "last_day": "2027-01-08"}
        address = f"{REQUESTS}{client.post(REQUESTS, data, format='json').data['id']}/"
        with patch("plane.app.views.time_off.files.get_asset_object_metadata"):
            file, days = while_open(
                lambda: upload(marco, address.split("/")[-2]),
                lambda: client.patch(address, {"last_day": "2027-01-07"}, format="json"),
            )
        assert (file.status_code, days.status_code) == (200, 200)
        row = client.get(address).data
        assert (row["last_day"], row["file"]["name"]) == (january(7), "CANARY-FILE.pdf")

    def test_a_doctors_note_can_come_later(self, ws, marco, lena, clock, upload):
        row_id = client_for(marco).post(f"{URL}sick/").data["id"]
        client_for(marco).patch(f"{URL}sick/", {"last_day": "2026-12-24"}, format="json")
        clock(2027, 1, 8, 12)
        assert upload(marco, row_id).status_code == 200
        assert client_for(lena).get(f"{REQUESTS}{row_id}/file/").status_code == 302
        # An admin can add it for them
        assert upload(ws.owner, row_id).status_code == 200

    def test_a_manager_opens_it_but_cannot_replace_it(self, lena, asked, upload):
        assert client_for(lena).get(f"{REQUESTS}{asked.id}/file/").status_code == 302
        assert upload(lena, asked.id).status_code == 403
        assert client_for(lena).delete(f"{REQUESTS}{asked.id}/file/").status_code == 403

    def test_a_file_of_another_request_cannot_be_attached(self, ws, marco, nora, asked, time_off):
        client = client_for(marco)
        other = time_off(marco, january(11), january(12))
        theirs = time_off(nora, january(11), january(12))
        ids = [
            client.post(f"{REQUESTS}{other.id}/file/", PDF, format="json").data["asset_id"],
            client_for(nora).post(f"{REQUESTS}{theirs.id}/file/", PDF, format="json").data["asset_id"],
            # Started by an admin, for the same request
            client_for(ws.owner).post(f"{REQUESTS}{asked.id}/file/", PDF, format="json").data["asset_id"],
            # Any other file of the workspace
            str(FileAsset.objects.create(attributes=PDF, size=1, workspace=ws, created_by=marco).id),
            str(asked.file_id),
            str(uuid4()),
            "x",
            None,
        ]
        for asset_id in ids:
            response = client.patch(f"{REQUESTS}{asked.id}/file/", {"asset_id": asset_id}, format="json")
            assert response.status_code == 404

    def test_refuses_types_and_sizes(self, marco, time_off, upload, settings):
        settings.FILE_SIZE_LIMIT = 5 * 1024 * 1024
        row = time_off(marco, january(4), january(5))
        for file_type in ("text/html", "x", None, ["application/pdf"]):
            response = upload(marco, row.id, type=file_type)
            assert (response.status_code, response.data["error"]) == (400, "This type of file can't be uploaded.")
        for size in (0, -1, 5 * 1024 * 1024 + 1, "x", None):
            response = upload(marco, row.id, size=size)
            assert (response.status_code, response.data["error"]) == (400, "Files can be up to 5 MB.")

    def test_no_file_for_time_off_that_was_taken_back(self, marco, time_off, upload):
        for state in ("withdrawn", "cancelled"):
            assert upload(marco, time_off(marco, january(4), state=state, last_day=january(5)).id).status_code == 400

    def test_the_general_file_endpoints_refuse_it(self, ws, marco, lena, nora, project, asked):
        """Not even its uploader or an admin gets it there, so a link can't go around."""
        asset = FileAsset.objects.get(pk=asked.file_id)
        key = str(asset.asset).split("/", 1)[1]
        v2, mine = f"/api/assets/v2/workspaces/northside/{asset.id}/", f"/api/assets/v2/user-assets/{asset.id}/"
        in_project = f"/api/assets/v2/workspaces/northside/projects/{project.id}/"
        old = f"/api/workspaces/file-assets/{ws.id}/{key}/"
        addresses = [
            ("get", v2),
            ("patch", v2),
            ("delete", v2),
            ("patch", mine),
            ("delete", mine),
            ("post", f"/api/assets/v2/workspaces/northside/restore/{asset.id}/"),
            ("get", f"/api/assets/v2/static/{asset.id}/"),
            ("get", f"/api/assets/v2/workspaces/northside/download/{asset.id}/"),
            ("get", f"{in_project}{asset.id}/"),
            ("patch", f"{in_project}{asset.id}/"),
            ("delete", f"{in_project}{asset.id}/"),
            ("get", f"{in_project}download/{asset.id}/"),
            ("delete", old),
            ("post", f"{old}restore/"),
            ("get", f"/api/v1/workspaces/northside/assets/{asset.id}/"),
            ("patch", f"/api/v1/workspaces/northside/assets/{asset.id}/"),
            ("patch", f"/api/v1/assets/user-assets/{asset.id}/"),
            ("delete", f"/api/v1/assets/user-assets/{asset.id}/"),
        ]
        storages = [f"plane.{place}.S3Storage" for place in ("app.views.asset.v2", "api.views.asset")]
        with patch(storages[0]) as one, patch(storages[1]) as two:
            for storage in (one, two):
                storage.return_value.generate_presigned_url.return_value = LINK
            for user in (nora, lena, marco, ws.owner):
                client = client_for(user)
                for method, address in addresses:
                    response = getattr(client, method)(address, {"is_uploaded": False}, format="json")
                    found = (user.first_name, method, address, response.status_code)
                    assert response.status_code in (400, 403, 404), found
                    assert LINK not in text_of(response) and "CANARY" not in text_of(response), found
                duplicate = client.post(
                    f"/api/assets/v2/workspaces/northside/duplicate-assets/{asset.id}/",
                    {"entity_type": "WORKSPACE_LOGO", "entity_id": str(ws.id)},
                    format="json",
                )
                assert duplicate.status_code in (400, 403, 404)
                # This one always answers 200
                assert client.get(old).data == {"error": "Asset key does not exist", "status": False}
                check = client.get(f"/api/assets/v2/workspaces/northside/check/{asset.id}/")
                assert check.status_code != 200 or check.data == {"exists": False}
        asset.refresh_from_db()
        assert (asset.is_uploaded, asset.is_deleted, asset.entity_identifier) == (True, False, str(asked.id))


class TestIdsInTheBody:
    def test_nobody_reaches_another_workspace(self, ws, other_ws, admin, person, marco, kind, clock):
        turn_on(other_ws, "time_off")
        set_up(other_ws)
        zed = person("Zed Far", workspace=other_ws)
        theirs = TimeOffKind.objects.get(workspace=other_ws, preset="holiday")
        row = TimeOff.objects.create(
            workspace=other_ws, person=zed, kind=theirs, first_day=january(4), last_day=january(5), state="approved"
        )
        days = {"first_day": "2027-01-04", "last_day": "2027-01-05"}
        own = {"kind_id": str(kind("holiday").id), **days}
        for data in ({**own, "person_id": str(zed.id)}, {**own, "kind_id": str(theirs.id)}):
            assert admin.post(REQUESTS, data, format="json").status_code == 404
            assert admin.get(f"{REQUESTS}preview/", data).status_code == 404
        assert admin.get(f"{REQUESTS}preview/", {**own, "request_id": str(row.id)}).status_code == 404
        correction = {"year_start": "2026-01-01", "note": "x", "amount": 1}
        for ids in ((zed.id, own["kind_id"]), (marco.id, theirs.id)):
            data = {**correction, "person_id": str(ids[0]), "kind_id": str(ids[1])}
            assert admin.patch(f"{URL}allowances/", data, format="json").status_code == 404
        assert not TimeOff.objects.filter(workspace=ws).exists()
        assert not TimeOffAllowance.objects.filter(note="x").exists()

    def test_someone_in_both_workspaces_keeps_them_apart(self, ws, other_ws, marco, time_off, clock):
        """Being an admin there gives nothing here."""
        turn_on(other_ws, "time_off")
        set_up(other_ws)
        WorkspaceMemberFactory(workspace=other_ws, member=marco, role=15)
        WorkspaceMemberFactory(workspace=ws, member=other_ws.owner, role=15)
        row = time_off(marco, january(4), january(5))
        olga = client_for(other_ws.owner)
        assert olga.get(f"{REQUESTS}{row.id}/").status_code == 404
        assert olga.get(f"{OTHER}/time-off/requests/{row.id}/").status_code == 404
        assert olga.get(f"{OTHER}/time-off/requests/?scope=team").data["total"] == 0
        assert olga.get(f"{OTHER}/time-off/away/?first=2027-01-01&last=2027-01-31").data["people"] == []
