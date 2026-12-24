# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""What people do in the app starts the rules that wait for it."""

from datetime import timedelta
from unittest import mock

import pytest
from django.utils import timezone

from plane.db.models import (
    APIToken,
    AutomationRun,
    ClientCompany,
    ClientWorkItem,
    IntakeIssue,
    TimeEntry,
    Timer,
)
from plane.utils.automations.engine import pause

from .helpers import (
    BASE,
    add_item,
    add_request,
    add_rule,
    api,
    content,
    tell,
)

pytestmark = [pytest.mark.contract, pytest.mark.django_db]


@pytest.fixture
def after(django_capture_on_commit_callbacks):
    """Do something the way the app does, with everything that follows once it's saved."""

    def run(user, method, path, data=None, status=200, base=BASE):
        with django_capture_on_commit_callbacks(execute=True):
            answer = getattr(api(user), method)(f"{base}{path}", data, format="json")
        assert answer.status_code == status, getattr(answer, "data", answer)
        return answer

    return run


class TestTime:
    @pytest.fixture
    def rule(self, tess, ws):
        return add_rule(tess, ws, "time_entry.logged", [tell("person", text="{person} {minutes}")])

    def body(self, minutes=90):
        return {"minutes": minutes, "date": timezone.now().date().isoformat()}

    def test_time_typed_in(self, rule, omar, web, item, after, told):
        after(omar, "post", f"/projects/{web.id}/issues/{item.id}/time/", self.body(), 201)
        assert told.texts == ["Omar Reed 90"]
        run = AutomationRun.objects.get()
        assert (run.state, run.record_id, run.depth) == ("done", TimeEntry.objects.get().id, 0)
        assert run.started_by == {"kind": "event", "actor": "Omar Reed", "actor_id": str(omar.id)}

    def test_time_without_a_work_item(self, tess, ws, omar, web, after, told):
        add_rule(tess, ws, "time_entry.logged", [tell("person", text="{person} {name}")])
        data = {**self.body(), "project_id": str(web.id), "note": "Kick-off call"}
        after(omar, "post", "/time/entries/", data, 201)
        assert told.texts == ["Omar Reed Kick-off call"]

    def test_time_from_the_timer(self, rule, omar, web, item, after, told):
        Timer.objects.create(issue=item, project=web, user=omar, seconds=600)
        after(omar, "post", "/timer/stop/", self.body(10), 204)
        assert told.texts == ["Omar Reed 10"]

    def test_the_timer_that_makes_room_for_the_next(self, rule, omar, web, item, after, told):
        Timer.objects.create(issue=item, project=web, user=omar, seconds=600)
        other = add_item(web, "Other")
        after(
            omar,
            "post",
            "/timer/",
            {"issue_id": str(other.id), "project_id": str(web.id), "save_current": True},
            201,
        )
        assert told.texts == ["Omar Reed 10"]

    def test_a_correction_is_not_logged_again(self, rule, omar, web, item, after, told):
        entry = TimeEntry.objects.create(
            issue=item, project=web, work_item="x", user=omar, date=timezone.now().date(), minutes=5
        )
        after(omar, "patch", f"/time/entries/{entry.id}/", {"minutes": 6}, 204)
        assert told.messages == []

    def test_time_is_saved_whatever_happens_to_the_rules(self, rule, omar, web, item, after):
        with mock.patch("plane.utils.automations.engine._start_for", side_effect=ValueError):
            after(omar, "post", f"/projects/{web.id}/issues/{item.id}/time/", self.body(), 201)
        assert TimeEntry.objects.count() == 1


class TestAnswersToRequests:
    """An accepted or declined request is in the history of the request, once."""

    @pytest.fixture
    def recorded(self):
        with mock.patch("plane.utils.request_history.record_activity") as patched:
            yield patched

    def answer(self, after, user, item, expect=200, **data):
        project = item.project
        return after(user, "patch", f"/projects/{project.id}/inbox-issues/{item.issue_id}/", data, expect)

    @pytest.mark.parametrize("status, word", [(1, "accepted"), (-1, "declined")])
    def test_an_answer_is_recorded(self, tess, web, acme, after, recorded, status, word):
        item = add_request(web, acme)
        self.answer(after, tess, item, status=status)
        [(args, kwargs)] = [(call.args, call.kwargs) for call in recorded.call_args_list]
        [changed] = kwargs["changes"]
        assert args == (item, "updated") and kwargs["actor"] == tess
        assert (changed.field, changed.old, changed.new) == ("status", "waiting", word)

    def test_only_when_the_answer_is_new(self, tess, web, acme, after, recorded):
        item = add_request(web, acme)
        self.answer(after, tess, item, status=1)
        self.answer(after, tess, item, status=1)
        assert recorded.call_count == 1

    def test_waiting_longer_is_no_answer(self, tess, web, acme, after, recorded):
        later = (timezone.now() + timedelta(days=2)).isoformat()
        self.answer(after, tess, add_request(web, acme), status=0, snoozed_till=later)
        assert recorded.call_count == 0

    def test_work_of_the_team_in_intake_is_no_request(self, tess, web, acme, after, recorded):
        item = add_request(web, acme)
        ClientWorkItem.objects.filter(pk=item.pk).delete()
        self.answer(after, tess, item, status=1)
        assert recorded.call_count == 0

    def test_a_member_who_may_not_answer(self, omar, web, acme, after, recorded):
        item = add_request(web, acme)
        self.answer(after, omar, item, expect=403, status=1)
        assert IntakeIssue.objects.get().status == -2 and recorded.call_count == 0

    def test_an_answer_through_the_public_api(self, tess, web, acme, after, recorded):
        item = add_request(web, acme)
        token = APIToken.objects.create(user=tess, label="Key", workspace=web.workspace)
        client = api(None)
        answer = client.patch(
            f"/api/v1/workspaces/northside/projects/{web.id}/intake-issues/{item.issue_id}/",
            {"status": 1},
            format="json",
            headers={"x-api-key": token.token},
        )
        assert answer.status_code == 200, answer.data
        assert recorded.call_count == 1 and recorded.call_args.kwargs["source"] == "api"


def test_a_new_client_is_recorded(ws, tess, web, after):
    with (
        mock.patch("plane.app.views.portal.team.record_activity") as recorded,
        mock.patch("plane.app.views.portal.team.client_invitation_email"),
    ):
        after(tess, "post", "/clients/", {"name": "Dune", "email": "di@dune.test", "project_id": str(web.id)}, 201)
    company = ClientCompany.objects.get(name="Dune")
    assert recorded.mock_calls == [
        mock.call(company, "created", actor=tess),
        mock.call(company.contacts.get(), "created", actor=tess),
    ]


class TestHistoryOfRules:
    """Whatever happens to a rule is in the workspace's history: that it changed and where, never what it says."""

    @pytest.fixture
    def recorded(self):
        with mock.patch("plane.utils.automations.rules.record_activity") as patched:
            yield lambda: [
                (
                    call.args[1],
                    call.kwargs["actor"],
                    [(change.field, change.old, change.new) for change in call.kwargs.get("changes", ())],
                )
                for call in patched.call_args_list
            ]

    def test_from_made_to_deleted(self, tess, after, recorded):
        body = content("work_item.created", [tell(tess)])
        made = after(tess, "post", "/automations/", body, 201).data
        path = f"/automations/{made['id']}/"
        after(tess, "patch", path, {"name": "Better", "actions": [tell(tess, text="Hi")], "version": 1})
        after(tess, "patch", path, {"state": "on"})
        after(tess, "patch", path, {"state": "on"})
        after(tess, "patch", path, {"state": "off"})
        after(tess, "delete", path, status=204)
        assert recorded() == [
            ("created", tess, []),
            ("updated", tess, [("name", None, None), ("then", None, None)]),
            ("updated", tess, [("state", "off", "on")]),
            ("updated", tess, [("state", "on", "off")]),
            ("deleted", tess, []),
        ]

    def test_a_rule_that_pauses_itself(self, tess, ws, recorded):
        pause(add_rule(tess, ws, actions=[tell(tess)]), "failing")
        assert recorded() == [("updated", None, [("state", "on", "paused")])]
