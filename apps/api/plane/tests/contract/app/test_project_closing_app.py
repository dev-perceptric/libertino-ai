# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

# The imported fixtures are used by name
# ruff: noqa: F401, F811

"""Closing a project shows what is still open, archives it, and opening it again brings things back."""

from datetime import timedelta
from threading import Event
from unittest import mock
from uuid import uuid4

import pytest
from django.core import mail
from django.db import connection
from django.utils import timezone

from plane.bgtasks.bulk_change_task import tell_clients_about_bulk_change
from plane.bgtasks.deletion_task import hard_delete
from plane.db.models import (
    BulkChange,
    ClientCompanyProject,
    ClientWorkItem,
    DraftIssue,
    FileAsset,
    Intake,
    IntakeIssue,
    Issue,
    IssueComment,
    IssueLabel,
    Label,
    Project,
    ProjectClosing,
    ReviewRound,
    State,
    TimeEntry,
    Timer,
    UserFavorite,
)
from plane.tests.northside import (
    BASE,
    PORTAL,
    add_comment,
    add_file,
    add_item,
    admin,
    at_once,
    bakery,
    brand,
    cleo,
    client_for,
    dana,
    eager,
    item,
    log_hours,
    lumen,
    make_company,
    make_project,
    other_ws,
    person,
    send_review,
    share,
    web,
    ws,
)
from plane.utils import registry
from plane.utils.bulk_changes import SetFields, Undo, run_bulk_change
from plane.utils.closing import CloseCheck

pytestmark = [pytest.mark.contract, pytest.mark.django_db]


def _url(project, base=BASE):
    return f"{base}/projects/{project.id}/close/"


def _close(client, project, **data):
    return client.post(_url(project), data, format="json")


def _add_request(project, company, person, status=-2):
    intake = Intake.objects.get_or_create(project=project, defaults={"name": "Intake", "is_default": True})[0]
    issue = add_item(project, "New menu")
    IntakeIssue.objects.create(intake=intake, project=project, issue=issue, status=status)
    return share(issue, company, is_request=True, requested_by=person)


@pytest.fixture
def busy(web, bakery, cleo, item, ws):
    """Two open work items, one finished, one review, one request, and hours."""
    add_item(web, "Finished", "completed")
    add_item(web, "Dropped", "cancelled")
    review = send_review(share(add_item(web, "Menu", "started"), bakery), sent_by=ws.owner)
    # A request that waits in Intake is no open work yet
    request = _add_request(web, bakery, cleo)
    triage = State.all_state_objects.create(name="Triage", group="triage", project=web, workspace=ws, color="#000")
    Issue.objects.filter(pk=request.issue_id).update(state=triage)
    log_hours(item)
    return review


class TestWhatIsOpen:
    def test_lists_what_is_open(self, admin, web, busy, bakery):
        data = admin.get(_url(web)).data
        assert {row["key"]: row["count"] for row in data["open"]} == {"work_items": 2, "reviews": 1, "requests": 1}
        assert (data["can_delete"], data["blocked_by"]) == (False, ["hours"])
        assert (data["is_closed"], data["closed_at"], data["closed_by"], data["client_keeps_access"]) == (
            False,
            None,
            "",
            None,
        )
        assert data["clients"] == [{"id": str(bakery.id), "name": "Bakery"}]
        row = data["open"][-1]
        assert row == {
            "key": "requests",
            "text_key": "project_closing.open.requests",
            "count": 1,
            "url": f"/northside/projects/{web.id}/intake/",
            "can_resolve": False,
        }

    def test_nothing_open(self, admin, web):
        data = admin.get(_url(web)).data
        assert data["open"] == [] and data["can_delete"] is True

    def test_only_counts_this_project(self, admin, busy, brand):
        assert admin.get(_url(brand)).data["open"] == []


class TestClosing:
    def test_closing_archives_and_keeps_everything(self, admin, ws, web, busy, item):
        add_comment(item, ws.owner)
        add_file(item, ws.owner)
        UserFavorite.objects.create(
            user=ws.owner, workspace=ws, project=web, entity_type="project", entity_identifier=web.id
        )
        states = set(Issue.objects.filter(project=web).values_list("id", "state_id"))
        response = _close(admin, web, client_keeps_access=False)
        assert response.status_code == 200, response.data
        data = response.data
        assert (data["is_closed"], data["closed_by"], data["client_keeps_access"]) == (True, "Tess Hill", False)
        web.refresh_from_db()
        assert web.archived_at is not None
        assert TimeEntry.objects.count() == 1 and IssueComment.objects.count() == 1 and FileAsset.objects.count() == 1
        assert set(Issue.objects.filter(project=web).values_list("id", "state_id")) == states
        assert ReviewRound.objects.filter(decision="").count() == 1
        # As with archiving
        assert not UserFavorite.objects.exists()

    def test_the_client_keeps_access_unless_told_otherwise(self, admin, web):
        assert _close(admin, web).data["client_keeps_access"] is True

    def test_a_running_timer_can_still_be_saved(self, admin, ws, web, item):
        Timer.objects.create(issue=item, project=web, user=ws.owner, seconds=600)
        _close(admin, web)
        saved = admin.post(f"{BASE}/timer/stop/", {"minutes": 10, "date": "2026-12-10"}, format="json")
        assert saved.status_code == 204, saved.data
        assert TimeEntry.objects.get().project_id == web.id

    def test_taking_reviews_back_and_reopening(self, admin, web, busy):
        _close(admin, web, resolve=["reviews"])
        assert not ReviewRound.objects.exists()
        reopened = admin.delete(_url(web))
        assert (reopened.status_code, reopened.data["is_closed"]) == (200, False)
        assert ReviewRound.objects.get(decision="").id == busy.id
        web.refresh_from_db()
        assert web.archived_at is None
        assert ProjectClosing.objects.get().reopened_at is not None

    def test_a_newer_version_stays_when_reopening(self, admin, web, busy):
        """The team sent version 2 while the project was closed, so version 1 stays taken back."""
        _close(admin, web, resolve=["reviews"])
        newer = send_review(busy.client_item, version=2)
        assert admin.delete(_url(web)).status_code == 200
        assert [review.id for review in ReviewRound.objects.all()] == [newer.id]

    def _forget_what_was_deleted(self):
        """What the nightly cleanup does two months later."""
        long_ago = timezone.now() - timedelta(days=61)
        for model in (ReviewRound, UserFavorite):
            model.all_objects.filter(deleted_at__isnull=False).update(deleted_at=long_ago)
        hard_delete()

    def test_reviews_come_back_after_the_cleanup(self, admin, ws, web, busy):
        reminded_at = timezone.now()
        ReviewRound.objects.filter(pk=busy.pk).update(
            links=[{"title": "Draft", "url": "https://example.test"}], reminded_at=reminded_at
        )
        before = ReviewRound.objects.values().get()
        _close(admin, web, resolve=["reviews"])
        self._forget_what_was_deleted()
        assert not ReviewRound.all_objects.exists()
        reopened = admin.delete(_url(web))
        assert {row["key"]: row["count"] for row in reopened.data["open"]}["reviews"] == 1
        assert ReviewRound.objects.values().get() == before

    def test_reviews_of_someone_who_was_removed_come_back(self, admin, web, busy, person):
        sender = person()
        ReviewRound.objects.filter(pk=busy.pk).update(sent_by=sender, created_by=sender)
        _close(admin, web, resolve=["reviews"])
        self._forget_what_was_deleted()
        sender.delete()
        assert admin.delete(_url(web)).status_code == 200
        assert ReviewRound.objects.get().sent_by is None

    @pytest.mark.parametrize("cleaned_up", [False, True])
    def test_favorites_come_back(self, admin, ws, web, item, person, cleaned_up):
        ana = person(projects=[web])
        folder = UserFavorite.objects.create(
            user=ana, workspace=ws, name="Clients", is_folder=True, entity_type="folder"
        )
        for user, fields in ((ws.owner, {}), (ana, {"parent": folder})):
            UserFavorite.objects.create(
                user=user, workspace=ws, project=web, entity_type="project", entity_identifier=web.id, **fields
            )
        mine = UserFavorite.objects.filter(project=web).order_by("id")
        before = list(mine.values())
        _close(admin, web)
        assert not mine.exists()
        if cleaned_up:
            self._forget_what_was_deleted()
        admin.delete(_url(web))
        assert list(mine.values()) == before

    def test_a_folder_that_is_gone_does_not_hide_a_favorite(self, admin, ws, web):
        folder = UserFavorite.objects.create(
            user=ws.owner, workspace=ws, name="Old", is_folder=True, entity_type="folder"
        )
        UserFavorite.objects.create(
            user=ws.owner, workspace=ws, project=web, entity_type="project", entity_identifier=web.id, parent=folder
        )
        _close(admin, web)
        folder.delete()
        admin.delete(_url(web))
        assert UserFavorite.objects.get(project=web).parent_id is None

    def test_a_review_never_reaches_another_client(self, admin, web, busy, bakery, lumen, dana):
        ClientCompanyProject.objects.create(company=lumen, project=web)
        _close(admin, web, resolve=["reviews"])
        row = busy.client_item
        url = f"{BASE}/projects/{web.id}/issues/{row.issue_id}/client/"
        switched = admin.patch(url, {"is_shared": True, "company_id": str(lumen.id)}, format="json")
        assert switched.status_code == 400 and "closed" in switched.data["error"]
        # However it got there, what was for Bakery stays away from Lumen
        ClientWorkItem.objects.filter(pk=row.pk).update(company=lumen)
        assert admin.delete(_url(web)).status_code == 200
        assert not ReviewRound.objects.exists()
        assert client_for(dana).get(f"{PORTAL}/items/{row.id}/").data["rounds"] == []

    def test_sharing_can_still_stop_in_a_closed_project(self, admin, web, busy):
        _close(admin, web)
        row = busy.client_item
        url = f"{BASE}/projects/{web.id}/issues/{row.issue_id}/client/"
        assert admin.patch(url, {"is_shared": False}, format="json").status_code == 200
        assert ClientWorkItem.objects.get(pk=row.pk).is_shared is False

    def test_new_work_is_refused(self, admin, ws, web, item):
        _close(admin, web)
        count = Issue.objects.filter(project=web).count()
        Intake.objects.create(project=web, name="Intake", is_default=True)
        draft = DraftIssue.objects.create(name="Later", project=web, workspace=ws)
        DraftIssue.objects.filter(pk=draft.pk).update(created_by=ws.owner)
        calls = (
            (f"{BASE}/projects/{web.id}/issues/", {"name": "Too late"}),
            (f"{BASE}/projects/{web.id}/intake-issues/", {"issue": {"name": "Too late"}}),
            (f"{BASE}/draft-to-issue/{draft.id}/", {"name": "Later"}),
        )
        for url, data in calls:
            response = admin.post(url, data, format="json")
            assert (response.status_code, response.data) == (
                400, {"error": "This project is closed. Open it again to add work."}
            ), url  # fmt: skip
        assert Issue.objects.filter(project=web).count() == count

    @pytest.mark.parametrize("resolve", [["reviews", "nonsense"], ["hours"], ["requests"], "reviews", [{}]])
    def test_nothing_changes_when_closing_fails(self, admin, web, busy, resolve):
        response = _close(admin, web, resolve=resolve)
        assert response.status_code == 400
        web.refresh_from_db()
        assert web.archived_at is None
        assert ReviewRound.objects.filter(decision="").count() == 1 and not ProjectClosing.objects.exists()

    def test_a_second_close_is_refused(self, admin, web):
        _close(admin, web)
        again = _close(admin, web, client_keeps_access=False)
        assert (again.status_code, again.data["error"]) == (409, "Tess Hill already closed this project.")
        assert ProjectClosing.objects.get().client_keeps_access is True

    def test_opening_an_open_project_is_refused(self, admin, web):
        response = admin.delete(_url(web))
        assert (response.status_code, response.data["error"]) == (409, "This project is already open.")

    def test_a_project_archived_the_old_way_can_be_closed(self, admin, web):
        archived_at = timezone.now()
        Project.objects.filter(pk=web.id).update(archived_at=archived_at)
        data = admin.get(_url(web)).data
        assert (data["is_closed"], data["closed_at"], data["client_keeps_access"]) == (True, archived_at, None)
        assert _close(admin, web, client_keeps_access=False).data["client_keeps_access"] is False
        assert admin.delete(_url(web)).status_code == 200

    def test_close_open_close(self, admin, web):
        for _ in range(2):
            assert _close(admin, web).status_code == 200
            assert admin.delete(_url(web)).status_code == 200
        assert ProjectClosing.objects.count() == 2


class LabelCheck(CloseCheck):
    """What another feature adds: only what the contract asks for."""

    key = "labels"

    def count(self, record, reader):
        return Label.objects.filter(project=record).count()

    def url(self, record):
        return "/labels/"

    def resolve(self, record, actor):
        Label.objects.filter(project=record).update(deleted_at=timezone.now())


class ReturningLabelCheck(LabelCheck):
    def resolve(self, record, actor):
        names = list(Label.objects.filter(project=record).values_list("name", flat=True))
        super().resolve(record, actor)
        return names

    def reopen(self, record, kept, actor):
        for name in kept:
            Label.objects.create(name=name, project=record)


class CountingCheck(CloseCheck):
    key = "labels"

    def count(self, record, reader):
        return 1

    def url(self, record):
        return "/labels/"


class TestChecksOfOtherFeatures:
    @pytest.fixture(autouse=True)
    def label(self, web):
        return Label.objects.create(name="Print", project=web)

    @pytest.fixture
    def plug_in(self, monkeypatch):
        """Add a check the way a feature does."""
        return lambda check: monkeypatch.setattr(registry, "CLOSE_CHECKS", [f"{__name__}.{check.__name__}"])

    def test_a_check_that_only_takes_care_of_it(self, admin, web, plug_in):
        plug_in(LabelCheck)
        (row,) = admin.get(_url(web)).data["open"]
        assert (row["key"], row["count"], row["url"], row["can_resolve"]) == ("labels", 1, "/labels/", True)
        assert _close(admin, web, resolve=["labels"]).data["open"] == []
        assert admin.delete(_url(web)).status_code == 200
        assert not Label.objects.exists()

    def test_a_check_that_puts_things_back(self, admin, web, plug_in):
        plug_in(ReturningLabelCheck)
        _close(admin, web, resolve=["labels"])
        assert not Label.objects.exists()
        admin.delete(_url(web))
        assert Label.objects.get().name == "Print"

    def test_nothing_comes_back_that_was_left_as_it_is(self, admin, web, plug_in):
        plug_in(ReturningLabelCheck)
        _close(admin, web)
        admin.delete(_url(web))
        assert Label.objects.count() == 1

    def test_a_check_that_only_counts(self, admin, web, plug_in):
        plug_in(CountingCheck)
        (row,) = admin.get(_url(web)).data["open"]
        assert row["can_resolve"] is False
        assert _close(admin, web, resolve=["labels"]).status_code == 400


class TestFinishingTheWork:
    @pytest.fixture
    def later(self, django_capture_on_commit_callbacks):
        """Run what starts once a request is saved."""
        return lambda: django_capture_on_commit_callbacks(execute=True)

    def _tell_clients(self):
        change = BulkChange.objects.get()
        BulkChange.objects.update(finished_at=timezone.now() - timedelta(seconds=36))
        tell_clients_about_bulk_change(str(change.id))

    def _groups(self, project):
        return dict(Issue.objects.filter(project=project).values_list("name", "state__group"))

    @pytest.mark.parametrize("keeps_access", [True, False])
    def test_marking_work_done_while_closing(self, admin, web, busy, bakery, cleo, later, keeps_access):
        for name in ("Bread", "Cake"):
            share(add_item(web, name), bakery, is_request=True, requested_by=cleo, last_notified="accepted")
        before = self._groups(web)
        with later():
            data = _close(admin, web, resolve=["work_items"], client_keeps_access=keeps_access).data
        assert data["is_closed"] is True and "work_items" not in {row["key"] for row in data["open"]}
        after = self._groups(web)
        still = {"New menu": "triage", "Dropped": "cancelled"}
        assert after == {name: still.get(name, "completed") for name in before}
        assert not Issue.objects.filter(project=web, state__group="completed", completed_at__isnull=True).exists()
        self._tell_clients()
        assert [message.subject for message in mail.outbox] == (
            ["Finished: 2 of your requests"] if keeps_access else []
        )

    def test_reopening_brings_the_work_back(self, admin, web, busy, item, later):
        before = set(Issue.objects.filter(project=web).values_list("id", "state_id", "completed_at"))
        with later():
            _close(admin, web, resolve=["work_items"])
        # Long after the time to undo a change is over
        BulkChange.objects.update(finished_at=timezone.now() - timedelta(days=40))
        dropped = State.objects.get(project=web, group="cancelled")
        Issue.objects.filter(pk=item.pk).update(state=dropped)
        with later():
            assert admin.delete(_url(web)).status_code == 200
        after = set(Issue.objects.filter(project=web).values_list("id", "state_id", "completed_at"))
        assert {row for row in before if row[0] != item.id} == {row for row in after if row[0] != item.id}
        item.refresh_from_db()
        assert item.state_id == dropped.id

    def test_someone_else_can_open_it_again(self, admin, web, busy, person, later):
        lead = client_for(person(projects=[web], role=15, project_role=20))
        with later():
            _close(admin, web, resolve=["work_items"])
        with later():
            assert lead.delete(_url(web)).status_code == 200
        assert self._groups(web)["Menu"] == "started"

    def test_finishing_a_request_again_is_news_again(self, admin, web, bakery, cleo, later):
        row = share(add_item(web, "Bread"), bakery, is_request=True, requested_by=cleo, last_notified="accepted")
        with later():
            _close(admin, web, resolve=["work_items"])
        self._tell_clients()
        assert ClientWorkItem.objects.get(pk=row.pk).last_notified == "done"
        with later():
            admin.delete(_url(web))
        assert ClientWorkItem.objects.get(pk=row.pk).last_notified != "done"
        assert len(mail.outbox) == 1

    def test_reopen_while_it_runs_is_409(self, admin, web, later):
        for number in range(51):
            add_item(web, f"Page {number}")
        with mock.patch("plane.bgtasks.bulk_change_task.run_bulk_change_task"), later():
            _close(admin, web, resolve=["work_items"])
        response = admin.delete(_url(web))
        assert response.status_code == 409
        assert response.data["error"] == "We're still marking its work as done. Try again in a moment."
        web.refresh_from_db()
        assert web.archived_at is not None and ProjectClosing.objects.get().reopened_at is None

    def test_big_project_closes_at_once(self, admin, web, later, eager):
        for number in range(60):
            add_item(web, f"Page {number}")
        with mock.patch("plane.bgtasks.bulk_change_task.run_bulk_change_task.delay") as task:
            with later():
                assert _close(admin, web, resolve=["work_items"]).status_code == 200
        web.refresh_from_db()
        assert web.archived_at is not None and set(self._groups(web).values()) != {"completed"}
        run_bulk_change(*task.call_args.args)
        assert set(self._groups(web).values()) == {"completed"}
        with later():
            assert admin.delete(_url(web)).status_code == 200
        assert "completed" not in self._groups(web).values()

    def test_it_is_not_a_change_of_their_own(self, admin, web, busy, later):
        """Undoing it on its own would leave the project closed with nothing to put back."""
        with later():
            _close(admin, web, resolve=["work_items"])
        change = BulkChange.objects.get()
        assert admin.get(f"{BASE}/bulk-changes/").data["change"] is None
        assert admin.get(f"{BASE}/bulk-changes/{change.id}/").status_code == 404
        assert admin.post(f"{BASE}/bulk-changes/{change.id}/undo/").status_code == 404

    @pytest.mark.parametrize("problem", ["no state", "error"])
    def test_nothing_is_closed_when_it_fails(self, admin, web, busy, later, problem):
        if problem == "no state":
            Issue.objects.filter(state__group="completed").delete()
            State.objects.filter(project=web, group="completed").delete()
        with mock.patch("plane.utils.bulk_changes.SetFields.apply", side_effect=ValueError("Broken")), later():
            response = _close(admin, web, resolve=["reviews", "work_items"])
        assert response.status_code == 409
        web.refresh_from_db()
        assert web.archived_at is None and ReviewRound.objects.exists()
        assert not ProjectClosing.objects.exists() and not BulkChange.objects.exists()


class TestAccess:
    @pytest.mark.parametrize(
        "role, project_role, expected",
        [(20, None, 200), (15, 20, 200), (15, 15, 403), (15, None, 403), (5, 5, 403), (5, None, 404)],
    )
    def test_who_can(self, web, person, role, project_role, expected):
        client = client_for(person(role=role, projects=[web] if project_role else [], project_role=project_role))
        assert client.get(_url(web)).status_code == expected
        assert _close(client, web).status_code == expected
        assert Project.objects.filter(pk=web.id, archived_at__isnull=False).exists() is (expected == 200)

    @pytest.mark.parametrize("role", [15, 5])
    def test_everyone_on_it_sees_who_closed_it(self, admin, web, person, role):
        reader = client_for(person(role=role, projects=[web], project_role=role))
        closed_by = _close(admin, web).data["closed_by"]
        seen = reader.get(_url(web))
        assert (seen.status_code, seen.data["is_closed"], seen.data["closed_by"]) == (200, True, closed_by)
        assert closed_by and not seen.data["clients"] and not seen.data["open"] and not seen.data["can_delete"]
        assert reader.delete(_url(web)).status_code == 403

    def test_a_secret_project_is_not_given_away(self, web, person):
        Project.objects.filter(pk=web.id).update(network=0)
        outsider = client_for(person())
        secret, unknown = outsider.get(_url(web)), outsider.get(f"{BASE}/projects/{uuid4()}/close/")
        assert secret.status_code == unknown.status_code == 404
        assert secret.data == unknown.data and secret.data["error"]

    def test_members_get_a_reason(self, web, person):
        response = _close(client_for(person(projects=[web])), web)
        assert response.data["error"] == "Only project admins can close a project."

    def test_clients_and_other_workspaces(self, admin, web, cleo, other_ws):
        assert client_for(cleo).get(_url(web)).status_code == 403
        assert admin.get(_url(other_ws.project)).status_code == 404
        assert _close(admin, other_ws.project).status_code == 404
        assert admin.post(_url(other_ws.project, "/api/workspaces/southside")).status_code == 403
        other_ws.project.refresh_from_db()
        assert other_ws.project.archived_at is None


@pytest.mark.django_db(transaction=True)
class TestAtTheSameMoment:
    def test_two_people_close(self, admin, ws, web):
        answers = at_once(
            lambda: _close(admin, web, client_keeps_access=True),
            lambda: _close(client_for(ws.owner), web, client_keeps_access=False),
        )
        assert sorted(answer.status_code for answer in answers) == [200, 409]
        winner = next(answer for answer in answers if answer.status_code == 200)
        assert ProjectClosing.objects.get().client_keeps_access is winner.data["client_keeps_access"]

    @pytest.mark.parametrize("what", ["change", "undo"])
    def test_a_bulk_change_in_the_same_project(self, admin, ws, web, what):
        """Both take the project first, so neither waits for the other forever."""
        ids = [str(add_item(web, f"Page {number}").id) for number in range(45)]
        label = Label.objects.create(name="Urgent", project=web, workspace=ws)
        values = {"labels": {"ids": [str(label.id)], "mode": "add"}}
        change = {"kind": "set", "issue_ids": ids, "values": values}
        has_the_items = Event()

        def hold_on():
            has_the_items.set()
            # Long enough for closing to get to the work items
            with connection.cursor() as cursor:
                cursor.execute("SELECT pg_sleep(1)")

        def apply(handler, planned):
            if what == "change" and "labels" in handler.values:
                hold_on()
            return real_apply(handler, planned)

        def restore(undoing, *args):
            hold_on()
            return real_restore(undoing, *args)

        def close():
            has_the_items.wait(10)
            return _close(admin, web, resolve=["work_items"])

        real_apply, real_restore = SetFields.apply, Undo.restore_fields
        with (
            mock.patch("plane.utils.bulk_changes.issue_activity"),
            mock.patch("plane.utils.bulk_changes.model_activity"),
            mock.patch.object(SetFields, "apply", autospec=True, side_effect=apply),
            mock.patch.object(Undo, "restore_fields", autospec=True, side_effect=restore),
        ):
            client, url = client_for(ws.owner), f"{BASE}/bulk-changes/"
            if what == "undo":
                made = client.post(url, change, format="json").data["change"]
                url, change = f"{url}{made['id']}/undo/", {}
            changed, closed = at_once(lambda: client.post(url, change, format="json"), close)
        state = "done" if what == "change" else "undone"
        assert changed.status_code in (200, 201) and changed.data["change"]["state"] == state, changed.data
        assert closed.status_code == 200, closed.data
        assert not Issue.objects.filter(project=web).exclude(state__group="completed").exists()
        assert IssueLabel.objects.filter(label=label).count() == (45 if what == "change" else 0)

    def test_two_people_open(self, admin, ws, web):
        _close(admin, web)
        answers = at_once(lambda: admin.delete(_url(web)), lambda: client_for(ws.owner).delete(_url(web)))
        assert sorted(answer.status_code for answer in answers) == [200, 409]
