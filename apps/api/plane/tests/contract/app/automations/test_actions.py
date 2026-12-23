# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""What rules do: tell, change, make, comment, email the client and ask for an update."""

from datetime import date, timedelta
from unittest import mock

import pytest
from django.utils import timezone

from plane.db.models import (
    Automation,
    AutomationRun,
    ClientCompany,
    ClientContact,
    IntakeIssue,
    Issue,
    IssueActivity,
    IssueAssignee,
    IssueComment,
    IssueLabel,
    Label,
    Module,
    ModuleIssue,
    Project,
    ProjectMember,
    State,
)

from .helpers import (
    add_client,
    add_item,
    add_person,
    add_request,
    add_review,
    add_rule,
    change,
    event,
    only,
    share,
    state,
    tell,
)

pytestmark = [pytest.mark.contract, pytest.mark.django_db]


@pytest.fixture
def do(ws, tess, fire):
    """Run one rule with these actions for a record, and give back its steps."""

    def run(record, *actions, about="work_item", owner=None, projects=(), **data):
        trigger, verb = {
            "work_item": ("work_item.created", "created"),
            "request": ("request.created", "created"),
            "review": ("review.sent", "sent"),
            "project": ("project.created", "created"),
            "client": ("client.created", "created"),
            "client_contact": ("client.contact_joined", "joined"),
        }[about]
        # Only this one answers
        Automation.objects.filter(workspace=ws).update(state="off")
        add_rule(owner or tess, ws, trigger, actions, projects=projects, **data)
        sent = event(about, verb, record)
        if about == "project":
            sent["project_id"] = str(record.id)
        fire(sent)
        return AutomationRun.objects.filter(depth=0).order_by("-created_at").first().steps

    return run


def codes(steps):
    return [(step["state"], step["code"]) for step in steps]


def notes(step):
    return {note["code"]: note["params"] for note in step["notes"]}


class TestTell:
    def test_it_leaves_out_who_cannot_open_it(self, do, shop, omar, tess, told):
        (step,) = do(add_item(shop), tell(omar, tess))
        assert told.names == ["Tess"]
        assert step["state"] == "done" and step["params"] == {"names": ["Tess Hill"]}
        assert notes(step) == {"cannot_open": {"names": ["Omar Reed"]}}

    def test_nobody_can_open_it(self, do, shop, omar, told):
        (step,) = do(add_item(shop), tell(omar))
        assert (step["state"], step["code"], step["params"]) == ("skipped", "cannot_open", {"names": ["Omar Reed"]})
        assert told.messages == [] and AutomationRun.objects.get().state == "skipped"

    def test_nobody_to_tell(self, do, item, told):
        assert codes(do(item, tell("assigned"))) == [("skipped", "no_people")]

    def test_one_call_for_everyone(self, do, web, omar, lena, told):
        do(add_item(web, people=[omar, lena]), tell("assigned", by_email=True))
        call = told.notify.call_args
        assert told.notify.call_count == 1 and {user.first_name for user in call.args[0]} == {"Omar", "Lena"}
        assert call.kwargs["module"] == "automations" and "actor" not in call.kwargs
        assert call.kwargs["url"].startswith("/northside/browse/WEB-")
        assert call.kwargs["email"]["body"] == "Homepage needs you"
        assert call.kwargs["project_id"] == web.id

    def test_without_an_email(self, do, web, tess, told):
        do(add_item(web), tell(tess))
        assert told.notify.call_args.kwargs["email"] is None


class TestChange:
    def test_everything_at_once(self, do, ws, web, omar, tess, history):
        label = Label.objects.create(name="Design", project=web, workspace=ws)
        module = Module.objects.create(name="Launch", project=web, workspace=ws)
        item = add_item(web, people=[tess])
        (step,) = do(
            item,
            change(
                state={"group": "started"},
                people={"how": "add", "who": [{"user": str(omar.id)}]},
                due_date={"days": 7, "unit": "calendar", "from": "today"},
                start_date={"days": -2, "unit": "calendar", "from": "due_date"},
                priority="high",
                labels={"how": "add", "ids": [str(label.id)]},
                module=str(module.id),
            ),
            projects=[web],
        )
        item.refresh_from_db()
        due = timezone.now().date() + timedelta(days=7)
        assert (item.state.name, item.priority) == ("Doing", "high")
        assert abs(item.target_date - due) <= timedelta(days=1)
        assert item.target_date - item.start_date == timedelta(days=2)
        assert set(IssueAssignee.objects.filter(issue=item).values_list("assignee", flat=True)) == {omar.id, tess.id}
        assert (
            IssueLabel.objects.get(issue=item).label == label and ModuleIssue.objects.get(issue=item).module == module
        )
        assert step["state"] == "done" and step["notes"] == []
        shown = {row["field"]: (row["old"], row["new"]) for row in step["params"]["changes"]}
        assert shown["state"] == ("Todo", "Doing") and shown["priority"] == ("none", "high")
        assert shown["person"] == ("Tess Hill", "Tess Hill, Omar Reed") and shown["module"] == ("", "Launch")

        kinds = [call.kwargs["type"] for call in history.call_args_list]
        assert kinds == ["issue.activity.updated", "module.activity.created"]
        run = AutomationRun.objects.get(depth=0)
        assert run.touched[0]["id"] == str(item.id)
        assert set(run.touched[0]["fields"]) == {
            "state",
            "person",
            "due_date",
            "start_date",
            "priority",
            "label",
            "module",
        }

    def test_the_history_knows_a_rule_did_it(self, do, item, tess, history):
        (step,) = do(item, change(priority="high"))
        sent = history.call_args.kwargs
        assert sent["actor_id"] == str(tess.id)
        assert '"_source": "rule"' in sent["requested_data"] and '"_depth": 1' in sent["requested_data"]
        activity = IssueActivity.objects.get(issue=item, field="priority")
        assert activity.epoch == step["epoch"] and activity.actor == tess

    def test_nothing_to_change_is_quiet(self, do, web, omar, history):
        item = add_item(web, people=[omar], priority="high", state_name="Doing")
        (step,) = do(
            item,
            change(priority="high", state={"group": "started"}, people={"how": "add", "who": [{"user": str(omar.id)}]}),
        )
        assert (step["state"], step["code"]) == ("skipped", "already_so") and not history.called

    def test_a_fixed_state(self, do, web, item):
        done = state(web, "Done")
        do(item, change(state={"id": str(done.id)}), projects=[web])
        item.refresh_from_db()
        assert item.state == done and item.completed_at

    def test_a_project_without_such_a_state(self, do, web, item):
        State.objects.filter(project=web, group="started").delete()
        assert codes(do(item, change(state={"group": "started"}))) == [("skipped", "no_state")]

    def test_setting_replaces(self, do, ws, web, omar, tess):
        old, new = (Label.objects.create(name=name, project=web, workspace=ws) for name in ("Old", "New"))
        item = add_item(web, people=[tess])
        IssueLabel.objects.create(issue=item, label=old, project=web)
        do(
            item,
            change(people={"how": "set", "who": [{"user": str(omar.id)}]}, labels={"how": "set", "ids": [str(new.id)]}),
            projects=[web],
        )
        assert list(IssueAssignee.objects.filter(issue=item).values_list("assignee", flat=True)) == [omar.id]
        assert list(IssueLabel.objects.filter(issue=item).values_list("label", flat=True)) == [new.id]

    def test_people_from_outside_the_project_are_named(self, do, ws, web, item, omar):
        outsider = add_person(ws, "Paul Outer")
        (step,) = do(
            item,
            change(people={"how": "add", "who": [{"user": str(outsider.id)}, {"user": str(omar.id)}]}),
        )
        assert step["state"] == "done" and notes(step) == {"not_on_project": {"names": ["Paul Outer"]}}
        assert IssueAssignee.objects.get(issue=item).assignee == omar

    def test_dates_that_cross_are_left_alone(self, do, web):
        item = add_item(web, start_date=date(2030, 1, 1))
        (step,) = do(item, change(due_date={"days": 1, "unit": "calendar", "from": "today"}, priority="high"))
        item.refresh_from_db()
        assert item.target_date is None and item.priority == "high"
        assert step["state"] == "done" and list(notes(step)) == ["dates_crossed"]

    def test_counting_from_a_due_date_that_is_not_there(self, do, item):
        due = {"days": 1, "unit": "calendar", "from": "due_date"}
        assert codes(do(item, change(due_date=due))) == [("skipped", "no_due_date")]

    def test_a_waiting_request_keeps_its_state(self, do, web, acme, omar):
        """Moving it out of Intake would be accepting it. That's for a person."""
        request = add_request(web, acme)
        (step,) = do(
            request,
            change(state={"group": "started"}, people={"how": "add", "who": [{"user": str(omar.id)}]}),
            about="request",
        )
        request.issue.refresh_from_db()
        assert request.issue.state.group == "triage" and IntakeIssue.objects.get().status == -2
        assert step["state"] == "done" and list(notes(step)) == ["waiting_request"]
        assert IssueAssignee.objects.get(issue=request.issue).assignee == omar

    def test_a_change_that_happened_meanwhile_is_kept(self, do, web, omar, tess, item):
        """It adds to who is assigned now, and not to who was when the rule started."""
        from plane.utils.automations.actions import work

        original = work.locked

        def someone_else_first(issue):
            IssueAssignee.objects.get_or_create(issue=issue, assignee=tess, project=web)
            return original(issue)

        with mock.patch.object(work, "locked", side_effect=someone_else_first):
            do(item, change(people={"how": "add", "who": [{"user": str(omar.id)}]}))
        assert IssueAssignee.objects.filter(issue=item).count() == 2


class TestMake:
    def make(self, **data):
        return {"do": "make_work_item", "project": {"same": True}, "name": "Check {name}", **data}

    def test_new_work(self, do, ws, web, omar, tess, history):
        label = Label.objects.create(name="Design", project=web, workspace=ws)
        item = add_item(web, target_date=date(2027, 1, 4))
        (step,) = do(
            item,
            self.make(
                text="See {link}\n<b>now</b>",
                people=[{"user": str(omar.id)}],
                due_date={"days": -1, "unit": "calendar", "from": "due_date"},
                priority="urgent",
                labels=[str(label.id)],
            ),
            projects=[web],
        )
        made = Issue.objects.get(name="Check Homepage")
        assert (made.project, made.priority, made.target_date) == (web, "urgent", date(2027, 1, 3))
        assert made.created_by == tess and made.state.name == "Todo"
        assert "&lt;b&gt;now&lt;/b&gt;" in made.description_html and "/northside/browse/WEB-" in made.description_html
        assert IssueAssignee.objects.get(issue=made).assignee == omar and IssueLabel.objects.get(issue=made)
        assert step["params"] == {"name": f"WEB-{made.sequence_id} Check Homepage"} and step["item_id"] == str(made.id)
        assert AutomationRun.objects.get(depth=0).touched == [{"id": str(made.id), "fields": ["created"]}]

    def test_in_another_project(self, do, ws, web, shop, item, omar):
        (step,) = do(item, self.make(project={"id": str(shop.id)}, people=[{"user": str(omar.id)}]))
        made = Issue.objects.get(project=shop)
        assert step["state"] == "done" and notes(step) == {"not_on_project": {"names": ["Omar Reed"]}}
        assert not IssueAssignee.objects.filter(issue=made).exists()

    def test_a_project_the_owner_left(self, do, ws, tess, web, shop, item, fire):
        """She left the project after the rule was written, so it pauses and does nothing there."""
        rule = add_rule(tess, ws, actions=[self.make(project={"id": str(shop.id)})])
        ProjectMember.objects.filter(project=shop, member=tess).update(is_active=False)
        fire(event("work_item", "created", item))
        rule.refresh_from_db()
        assert rule.pause_detail == {"missing": [{"part": "then", "index": 0, "code": "project"}]}
        assert not Issue.objects.filter(project=shop).exists()

    def test_the_project_of_a_client(self, do, ws, web, shop, acme):
        assert codes(do(acme, self.make(name="Welcome {client}"), about="client")) == [("done", "")]
        assert Issue.objects.get().name == "Welcome Acme"
        both = add_client(ws, "Dune", web, shop)
        assert codes(do(both, self.make(), about="client"))[-1] == ("skipped", "no_project")
        assert codes(do(add_client(ws, "Echo"), self.make(), about="client"))[-1] == ("skipped", "no_project")

    def test_an_archived_project(self, do, shop, item):
        Project.objects.filter(pk=shop.pk).update(archived_at=timezone.now())
        assert codes(do(item, self.make(project={"id": str(shop.id)}))) == [("skipped", "no_project")]

    def test_later_steps_can_name_it(self, do, item, told):
        do(item, self.make(), tell("workspace_admins", text="{new_item} {new_item_link}"))
        made = Issue.objects.get(name="Check Homepage")
        key = f"WEB-{made.sequence_id}"
        assert told.texts[0].startswith(f"{key} Check Homepage ") and told.texts[0].endswith(f"/browse/{key}/")

    def test_a_failed_step_stops_only_what_needs_it(self, do, item, told, tess):
        from plane.utils.automations.actions.work import MakeWorkItem

        with (
            mock.patch.object(MakeWorkItem, "do", side_effect=ValueError("boom")),
            mock.patch("plane.utils.automations.runs.log_exception"),
        ):
            steps = do(
                item,
                self.make(),
                {"do": "comment", "text": "Made {new_item}", "for_client": False},
                tell(tess),
            )
        assert codes(steps) == [("failed", "unexpected"), ("skipped", "step_before_failed"), ("done", "")]
        assert told.names == ["Tess"] and not IssueComment.objects.exists()


class TestComment:
    def comment(self, text="Hi {people}", for_client=False):
        return {"do": "comment", "text": text, "for_client": for_client}

    def test_for_the_team(self, do, web, omar, tess, history):
        item = add_item(web, people=[omar])
        (step,) = do(item, self.comment("Hi {people}\n<script>x</script>"))
        comment = IssueComment.objects.get()
        assert (comment.access, comment.actor, comment.external_source) == ("INTERNAL", tess, "automation")
        assert comment.external_id == str(AutomationRun.objects.get(depth=0).id)
        assert comment.comment_html == "<p>Hi Omar Reed<br>&lt;script&gt;x&lt;/script&gt;</p>"
        assert step["comment_id"] == str(comment.id)
        assert history.call_args.kwargs["type"] == "comment.activity.created"
        assert '"_source": "rule"' in history.call_args.kwargs["requested_data"]

    def test_for_the_client(self, do, web, omar, acme, mailbox):
        item = add_item(web, people=[omar])
        assert codes(do(item, self.comment(for_client=True))) == [("skipped", "not_shared")]
        share(item, acme)
        (step,) = do(item, self.comment("Done, {people}{client}", for_client=True))[-1:]
        comment = IssueComment.objects.get()
        # Words for the team never reach a client
        assert comment.access == "EXTERNAL" and comment.comment_stripped == "Done, Acme"
        assert step["state"] == "done"
        assert [mail.to for mail in mailbox.outbox] == [[acme.contacts.get().email]]


class TestEmailClient:
    def email(self, **data):
        return {"do": "email_client", "subject": "About {name}", "text": "Hi {contact}\n{state}{link}", **data}

    def test_only_about_shared_work(self, do, web, item, acme, bolt, mailbox):
        assert codes(do(item, self.email())) == [("skipped", "not_shared")]
        hidden = add_item(web, "Hidden")
        share(hidden, acme, is_shared=False)
        assert codes(do(hidden, self.email())) == [("skipped", "not_shared")]
        assert mailbox.outbox == []

        given = share(add_item(web, "Logo <b>"), acme)
        (step,) = do(given.issue, self.email())
        (mail,) = mailbox.outbox
        assert mail.to == [acme.contacts.get().email] and mail.subject == "About Logo <b>"
        html = mail.alternatives[0][0]
        assert "Hi Cleo Park" in html and "Logo &lt;b&gt;" in html and "Todo" not in html
        assert f"/portal/northside/requests/{given.id}/" in html
        assert step["params"] == {"names": ["Cleo Park"]}
        assert AutomationRun.objects.filter(state="done").get().client == acme

    def test_the_subject_stays_one_line(self, do, web, acme, mailbox):
        item = add_item(web, "Logo\nBcc: evil@example.com")
        share(item, acme)
        do(item, self.email())
        (mail,) = mailbox.outbox
        assert mail.subject == "About Logo Bcc: evil@example.com" and mail.bcc == [] and len(mail.to) == 1

    def test_projects_have_one_client_or_none(self, do, ws, web, shop, acme, mailbox):
        assert codes(do(shop, self.email(), about="project"))[-1] == ("skipped", "no_client")
        assert codes(do(web, self.email(), about="project"))[-1] == ("done", "")
        add_client(ws, "Dune", web, contact="Dora Dale")
        assert codes(do(web, self.email(), about="project"))[-1] == ("skipped", "two_clients")
        assert len(mailbox.outbox) == 1

    def test_who_works_there(self, do, ws, web, acme, mailbox):
        assert codes(do(add_client(ws, "Empty"), self.email(), about="client")) == [("skipped", "no_contacts")]
        invited = ClientContact.objects.create(
            company=acme, invited_at=timezone.now(), email="new@example.com", name="Nils New"
        )
        left = add_person(ws, "Gone Contact", role=5)
        ClientContact.objects.create(company=acme, invited_at=timezone.now(), email=left.email, user=left, name="Gone")
        type(left).objects.filter(pk=left.pk).update(is_active=False)
        do(acme, self.email(), about="client")
        assert {mail.to[0] for mail in mailbox.outbox} == {acme.contacts.first().email, "new@example.com"}
        to_invited = next(mail for mail in mailbox.outbox if mail.to == ["new@example.com"])
        # They have no account yet, so every link opens their invitation
        assert f"/portal/northside/join/?token={invited.token}" in to_invited.alternatives[0][0]
        assert "/portal/northside/requests" not in to_invited.alternatives[0][0]

    def test_someone_who_joined_is_the_only_one(self, do, acme, mailbox):
        ClientContact.objects.create(company=acme, invited_at=timezone.now(), email="new@example.com", name="Nils New")
        do(acme.contacts.get(name="Cleo Park"), self.email(), about="client_contact")
        assert len(mailbox.outbox) == 1 and mailbox.outbox[0].subject == "About Cleo Park"

    def test_the_sixth_message_of_the_day_is_skipped(self, do, web, acme, bolt, shop, mailbox):
        """Emails and comments count together, and each client has its own five."""
        for number in range(3):
            given = share(add_item(web, f"Work {number}"), acme)
            steps = do(given.issue, self.email(), {"do": "comment", "text": "Hi", "for_client": True})
        assert codes(steps) == [("done", ""), ("skipped", "client_limit")]
        given = share(add_item(shop, "Other"), bolt)
        assert codes(do(given.issue, self.email())) == [("done", "")]
        AutomationRun.objects.update(started_at=timezone.now() - timedelta(days=1))
        assert codes(do(share(add_item(web, "Next day"), acme).issue, self.email()))[-1] == ("done", "")

    def test_a_review_reminder_waits_a_day(self, do, web, acme, mailbox):
        given = share(add_item(web), acme)
        review = add_review(given, reminded_at=timezone.now() - timedelta(hours=1))
        assert codes(do(review, self.email(), about="review")) == [("skipped", "heard_today")]
        assert AutomationRun.objects.get().client_messages == 0
        type(review).objects.filter(pk=review.pk).update(reminded_at=timezone.now() - timedelta(hours=25))
        assert codes(do(review, self.email(), about="review"))[-1] == ("done", "")
        review.refresh_from_db()
        assert timezone.now() - review.reminded_at < timedelta(minutes=1)

    def test_an_email_that_fails(self, do, web, acme, mailbox):
        ClientContact.objects.create(
            company=acme, invited_at=timezone.now(), email="second@example.com", name="Sam Second"
        )
        given = share(add_item(web), acme)
        sent = []

        def send(emails, *args, **kwargs):
            if emails == ["second@example.com"]:
                raise OSError("no connection")
            sent.extend(emails)

        with (
            mock.patch("plane.utils.automations.actions.client.send_portal_email", side_effect=send),
            mock.patch("plane.utils.automations.actions.client.log_exception"),
        ):
            (step,) = do(given.issue, self.email())
        assert (step["state"], step["code"], step["params"]) == ("failed", "email_failed", {"names": ["Sam Second"]})
        # Who got it is kept, so trying again doesn't send it twice
        assert step["sent"] == [str(acme.contacts.get(name="Cleo Park").id)] and len(sent) == 1

    def test_never_a_client_of_another_workspace(self, do, other, web, item, mailbox):
        share(item, other.client)
        ClientCompany.objects.filter(pk=other.client.pk).update(name="Coral")
        assert codes(do(item, self.email())) == [("skipped", "not_shared")] and mailbox.outbox == []


class TestNothingToSay:
    """Words that are left out can leave a message with nothing in it. Nobody gets that."""

    def test_the_client(self, do, web, acme, mailbox):
        given = share(add_item(web), acme)
        comment = {"do": "comment", "text": "{state}", "for_client": True}
        email = {"do": "email_client", "subject": "{state}", "text": "Hi"}
        steps = do(given.issue, comment, email, {**email, "subject": "Hi", "text": " {priority} "})
        assert codes(steps) == [("skipped", "nothing_to_say")] * 3
        assert mailbox.outbox == [] and not IssueComment.objects.exists()
        assert AutomationRun.objects.get().client_messages == 0

    def test_the_team(self, do, item, tess, told):
        steps = do(item, tell(tess, text="{due_date}"), {"do": "comment", "text": "{due_date}", "for_client": False})
        assert codes(steps) == [("skipped", "nothing_to_say")] * 2
        assert told.messages == [] and not IssueComment.objects.exists()


class TestProgressOfRequests:
    """A client gets an email when their request is done. When a rule does that, it counts as one of the five."""

    @pytest.fixture
    def accepted(self, web, acme):
        def make(number=0):
            request = add_request(web, acme, name=f"Request {number}", status=1, last_notified="accepted")
            type(request.issue).objects.filter(pk=request.issue_id).update(state=state(web, "Todo"))
            return request

        return make

    def test_the_sixth_of_the_day_is_not_sent(self, do, accepted, history, mailbox):
        finish = change(state={"group": "completed"})
        for number in range(7):
            (step,) = do(accepted(number), finish, about="request")
            assert step["state"] == "done"
            assert list(notes(step)) == (["progress_not_sent"] if number > 4 else [])
        assert [mail.subject for mail in mailbox.outbox] == [f"Finished: Request {number}" for number in range(5)]
        assert Issue.objects.filter(state__group="completed").count() == 7
        assert sum(AutomationRun.objects.values_list("client_messages", flat=True)) == 5

    def test_a_change_the_client_does_not_hear_of_is_free(self, do, accepted, history, mailbox):
        do(accepted(), change(state={"group": "started"}), about="request")
        do(accepted(1), change(priority="high"), about="request")
        assert mailbox.outbox == []
        assert sum(AutomationRun.objects.values_list("client_messages", flat=True)) == 0


class TestAskUpdate:
    def test_the_lead_is_asked(self, do, web, lena, told):
        Project.objects.filter(pk=web.pk).update(project_lead=lena)
        (step,) = do(web, {"do": "ask_update"}, about="project")
        assert told.messages == [("Lena", "automation_rules.ask_update", {"project": "Project WEB", "rule": "Rule"})]
        assert told.notify.call_args.kwargs["url"] == f"/northside/projects/{web.id}/overview/"
        assert step["params"] == {"names": ["Lena Voss"]}

    def test_a_project_without_a_lead(self, do, item, told):
        assert codes(do(item, {"do": "ask_update"})) == [("skipped", "no_lead")] and told.messages == []


def test_conditions_with_an_empty_group_still_run(do, item, told):
    do(item, tell("workspace_admins"), conditions=only(only()))
    assert told.names == ["Tess"]
