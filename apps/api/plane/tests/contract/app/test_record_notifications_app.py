# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Notifications about new kinds of records: who hears, how, and what happens when a module is off."""

import pytest
from django.core import mail

from plane.bgtasks.notify_task import send_record_emails
from plane.db.models import Issue, IssueAssignee, Notification, NotificationSwitch, ProjectUpdate
from plane.tests.team import BASE, OTHER, client_for, member_of
from plane.utils.modules import turn_off, turn_on
from plane.utils.notify import notify

pytestmark = [pytest.mark.contract, pytest.mark.django_db]

LIST = f"{BASE}/users/notifications/"
COUNT = f"{LIST}unread/"
SWITCHES = f"{BASE}/notification-switches/"
EMAIL = {
    "subject": "Marco suggested new hours",
    "heading": "Marco suggested new hours",
    "body": "Have a look.",
    "button": "Open working hours",
}


@pytest.fixture
def update(ws, project):
    return ProjectUpdate.objects.create(project=project, author=ws.owner, health="on_track", text="Good")


@pytest.fixture
def tell(ws, update, monkeypatch, django_capture_on_commit_callbacks):
    """Notify, and send the emails right away as the worker would."""
    monkeypatch.setattr(send_record_emails, "delay", send_record_emails)

    def run(receivers, module="workspace", email=EMAIL, **extra):
        data = {
            "workspace": ws,
            "record": update,
            "text_key": "working_hours.notify.suggested",
            "params": {"name": "Marco", "date": "2027-01-04"},
            "url": "/northside/settings/working-hours/",
            **extra,
        }
        with django_capture_on_commit_callbacks(execute=True):
            notify(receivers, module=module, email=email, **data)

    return run


def _receivers():
    return {row.receiver_id for row in Notification.objects.all()}


def _mailed():
    return sorted(address for message in mail.outbox for address in message.to)


def test_a_notification_says_what_the_app_needs(ws, person, project, update, tell):
    lena = person("Lena Berg")
    tell([lena], module="time", actor=ws.owner, project_id=project.id)
    row = Notification.objects.get()
    assert (row.receiver, row.triggered_by, row.workspace, row.project) == (lena, ws.owner, ws, project)
    assert (row.entity_name, row.entity_identifier, row.sender) == ("project_update", update.id, "module:time")
    assert row.title == "working_hours.notify.suggested"
    assert row.data == {
        "text_key": "working_hours.notify.suggested",
        "params": {"name": "Marco", "date": "2027-01-04"},
        "url": "/northside/settings/working-hours/",
    }


def test_actor_guests_and_people_who_left_hear_nothing(ws, other_ws, person, tell):
    lena, guest, gone, closed = person("Lena Berg"), person(role=5), person(), person(is_active=False)
    member = member_of(ws, gone)
    member.is_active = False
    member.save()
    # By user or by id, and one message for someone who is named twice
    tell([lena, lena.id, str(lena.id), guest, gone, closed, other_ws.owner, ws.owner, None], actor=ws.owner)
    assert _receivers() == {lena.id}
    assert Notification.objects.count() == 1
    assert _mailed() == [lena.email]


def test_nobody_left_is_fine(ws, tell):
    tell([ws.owner], actor=ws.owner)
    tell([])
    assert not Notification.objects.exists()
    assert mail.outbox == []


def test_without_an_email_text_nothing_is_mailed(ws, tell):
    tell([ws.owner], email=None)
    assert Notification.objects.count() == 1
    assert mail.outbox == []


def test_switches_work_apart(ws, person, tell):
    lena, marco, nora = person("Lena Berg"), person(), person("Nora Lind")
    NotificationSwitch.objects.create(workspace=ws, user=lena, module="workspace", in_app=False)
    NotificationSwitch.objects.create(workspace=ws, user=marco, module="workspace", email=False)
    # Another part of the app
    NotificationSwitch.objects.create(workspace=ws, user=nora, module="time", in_app=False, email=False)
    tell([lena, marco, nora])
    assert _receivers() == {marco.id, nora.id}
    assert _mailed() == sorted([lena.email, nora.email])


def test_nothing_is_mailed_when_the_change_is_rolled_back(ws, update, monkeypatch, django_capture_on_commit_callbacks):
    monkeypatch.setattr(send_record_emails, "delay", send_record_emails)
    with django_capture_on_commit_callbacks() as callbacks:
        notify(
            [ws.owner],
            workspace=ws,
            module="workspace",
            record=update,
            text_key="x",
            params={},
            url="/northside/",
            email=EMAIL,
        )
    # It waits for the commit
    assert (len(callbacks), mail.outbox) == (1, [])


def test_email_has_subject_button_and_link(ws, tell, settings):
    settings.WEB_URL = "https://app.example"
    tell([ws.owner])
    [message] = mail.outbox
    assert message.subject == "Marco suggested new hours"
    assert "Open working hours" in message.body and "Have a look." in message.body
    assert "https://app.example/northside/settings/working-hours/" in message.body


class TestList:
    @pytest.fixture
    def issue(self, ws, project):
        """A work item notification for Tess, and one she's assigned to."""
        issues = [Issue.objects.create(name=name, project=project, workspace=ws) for name in ("Homepage", "Menu")]
        IssueAssignee.objects.create(issue=issues[1], assignee=ws.owner, project=project, workspace=ws)
        for row in issues:
            Notification.objects.create(
                workspace=ws,
                project=project,
                receiver=ws.owner,
                entity_name="issue",
                entity_identifier=row.id,
                sender="in_app:issue_activities:subscribed",
                title="changed it",
            )
        return issues[1]

    def names(self, client, query=""):
        response = client.get(f"{LIST}{query}")
        assert response.status_code == 200
        rows = response.data["results"] if isinstance(response.data, dict) else response.data
        return [row["entity_name"] for row in rows]

    def test_list_has_work_items_and_records_newest_first(self, ws, admin, issue, tell):
        tell([ws.owner])
        expected = ["project_update", "issue", "issue"]
        assert self.names(admin) == expected
        assert self.names(admin, "?type=all&per_page=10&cursor=10:0:0") == expected

    def test_all_three_filters_together_are_no_filter(self, ws, admin, issue, tell):
        tell([ws.owner])
        assert self.names(admin, "?type=assigned,created,subscribed") == ["project_update", "issue"]

    @pytest.mark.parametrize("query", ["?type=assigned", "?type=assigned,created", "?type=assigned,subscribed"])
    def test_narrowed_filter_shows_work_items_only(self, ws, admin, issue, tell, query):
        tell([ws.owner])
        assert self.names(admin, query) == ["issue"]

    def test_mentions_have_no_records(self, ws, admin, issue, tell):
        tell([ws.owner])
        assert self.names(admin, "?mentioned=true") == []

    def test_mark_all_read_and_count_agree(self, ws, admin, issue, tell):
        tell([ws.owner])
        assert admin.get(COUNT).data["total_unread_notifications_count"] == 3
        assert admin.post(f"{LIST}mark-all-read/", {"type": "all"}, format="json").status_code == 200
        assert admin.get(COUNT).data["total_unread_notifications_count"] == 0

    def test_read_snooze_and_archive_work_as_for_work_items(self, ws, admin, tell):
        tell([ws.owner])
        url = f"{LIST}{Notification.objects.get().id}/"
        assert admin.post(f"{url}read/").data["read_at"]
        assert admin.patch(url, {"snoozed_till": "2027-01-04T08:00:00Z"}, format="json").status_code == 200
        assert self.names(admin, "?snoozed=true") == ["project_update"]
        assert admin.post(f"{url}archive/").status_code == 200
        assert self.names(admin, "?archived=true&snoozed=true") == ["project_update"]

    def test_module_off_sends_nothing_and_hides_what_was_there(self, ws, admin, tell):
        tell([ws.owner], module="time")
        turn_off(ws, "time")
        tell([ws.owner], module="time")
        tell([ws.owner], module="planning")
        assert Notification.objects.count() == 1
        assert len(mail.outbox) == 1
        assert self.names(admin) == []
        assert admin.get(COUNT).data["total_unread_notifications_count"] == 0
        admin.post(f"{LIST}mark-all-read/", {"type": "all"}, format="json")
        assert Notification.objects.get().read_at is None
        turn_on(ws, "time")
        assert self.names(admin) == ["project_update"]
        assert admin.get(COUNT).data["total_unread_notifications_count"] == 1

    def test_only_your_own_in_this_workspace(self, ws, other_ws, person, tell):
        lena = person("Lena Berg")
        person_in_both = client_for(other_ws.owner)
        tell([lena])
        assert self.names(client_for(person())) == []
        assert person_in_both.get(f"{OTHER}/users/notifications/").data == []
        assert self.names(client_for(lena)) == ["project_update"]


class TestSwitches:
    def test_everything_is_on_to_begin(self, admin):
        response = admin.get(SWITCHES)
        assert response.data == {
            "switches": [
                {"module": "workspace", "in_app": True, "email": True},
                {"module": "projects", "in_app": True, "email": True},
                {"module": "clients", "in_app": True, "email": True},
                {"module": "time", "in_app": True, "email": True},
            ]
        }

    def test_change_your_own(self, ws, admin, person):
        lena = person("Lena Berg")
        response = client_for(lena).patch(SWITCHES, {"module": "workspace", "email": False}, format="json")
        assert response.data["switches"][0] == {"module": "workspace", "in_app": True, "email": False}
        # The other half stays as it was
        response = client_for(lena).patch(SWITCHES, {"module": "workspace", "in_app": False}, format="json")
        assert response.data["switches"][0] == {"module": "workspace", "in_app": False, "email": False}
        assert NotificationSwitch.objects.get().user == lena
        assert admin.get(SWITCHES).data["switches"][0]["email"] is True

    def test_another_name_in_the_body_changes_nothing_for_them(self, ws, admin, person):
        data = {"module": "workspace", "email": False, "user": str(person().id), "workspace": "x"}
        assert admin.patch(SWITCHES, data, format="json").status_code == 200
        assert NotificationSwitch.objects.get().user == ws.owner

    @pytest.mark.parametrize("module", ["x", None, ["workspace"]])
    def test_unknown_switch_is_400(self, admin, module):
        response = admin.patch(SWITCHES, {"module": module, "email": False}, format="json")
        assert (response.status_code, response.data) == (400, {"error": "There are no notifications with that name."})

    @pytest.mark.parametrize("data", [{}, {"email": None}, {"in_app": "sometimes"}])
    def test_the_answer_is_on_or_off(self, admin, data):
        assert admin.patch(SWITCHES, {"module": "workspace", **data}, format="json").status_code == 400
        assert not NotificationSwitch.objects.exists()

    def test_guests_and_others_are_refused(self, person, other_ws):
        for client in (client_for(person(role=5)), client_for(other_ws.owner)):
            assert client.get(SWITCHES).status_code == 403
            assert client.patch(SWITCHES, {"module": "workspace", "email": False}, format="json").status_code == 403
