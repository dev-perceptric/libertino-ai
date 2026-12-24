# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""What rules can look at: which records they see, and every way to compare a field."""

from datetime import date, datetime, timedelta
from zoneinfo import ZoneInfo

import pytest

from plane.db.models import (
    IntakeIssue,
    IssueLabel,
    Label,
    Module,
    ModuleIssue,
    Project,
    ProjectMember,
    ProjectUpdate,
    TimeEntry,
)
from plane.utils.automations import parts
from plane.utils.automations.conditions import check, event_changes, matching_q
from plane.utils.automations.parts.base import About, Ctx, Field, Trigger, Word

from .helpers import add_client, add_item, add_request, add_review, event, only, share, state, when

pytestmark = [pytest.mark.contract, pytest.mark.django_db]

NOW = datetime(2026, 12, 23, 10, 0, tzinfo=ZoneInfo("UTC"))
TODAY = date(2026, 12, 23)


@pytest.fixture
def ctx(ws, tess):
    def make(owner=None, **data):
        return Ctx(workspace=ws, owner=owner or tess, now=NOW, **data)

    return make


@pytest.fixture
def matches(ctx):
    """Whether a rule would see this record as a match, asked in both ways it can be asked."""

    def ask(record, *items, about="work_item", join="all", **data):
        context = ctx(**data)
        kind = parts.abouts("northside")[about]
        group = only(*items, join=join)
        record = kind.base("northside").get(pk=record.pk)
        one = check(group, kind, context, record).matches
        rows = kind.rows(context.owner, "northside")
        many = rows.filter(matching_q(group, kind, context)).filter(pk=record.pk).exists()
        assert one == many, "one record and a list must agree"
        return one

    return ask


def rows_of(about, user, slug="northside"):
    return {about_name(record) for record in parts.abouts(slug)[about].rows(user, slug)}


def about_name(record):
    return getattr(record, "name", None) or str(record.pk)


class TestWhatTheySee:
    def test_only_live_work_of_the_team(self, ws, tess, omar, gina, web, shop, other):
        add_item(web, "Homepage")
        add_item(shop, "Cart")
        add_item(web, "Draft", is_draft=True)
        add_item(web, "Old", archived_at=TODAY)
        add_item(web, "Gone").delete()
        assert rows_of("work_item", tess) == {"Homepage", "Cart"}
        assert rows_of("work_item", omar) == {"Homepage"}
        assert rows_of("work_item", gina) == set()
        assert rows_of("work_item", other.owner) == set() and rows_of("work_item", other.owner, "southside") == {"Pier"}
        Project.objects.filter(pk=web.pk).update(archived_at=NOW)
        assert rows_of("work_item", tess) == {"Cart"} and rows_of("project", tess) == {"Project SHOP"}

    def test_a_request_that_waits_is_no_work_yet(self, tess, web, acme, omar, shop, bolt):
        request = add_request(web, acme)
        add_request(shop, bolt, "Menu")
        assert rows_of("work_item", tess) == set()
        abouts = parts.abouts("northside")
        assert set(abouts["request"].rows(omar, "northside")) == {request}
        assert abouts["request"].rows(tess, "northside").count() == 2

    def test_reviews_clients_contacts_and_hours(self, ws, tess, omar, gina, web, shop, acme, bolt, other):
        abouts = parts.abouts("northside")
        web_item, shop_item = add_item(web), add_item(shop)
        review = add_review(share(web_item, acme))
        add_review(share(shop_item, bolt))
        for issue, person in ((web_item, omar), (shop_item, tess)):
            TimeEntry.objects.create(
                issue=issue, project=issue.project, user=person, work_item="x", date=TODAY, minutes=5
            )
        assert set(abouts["review"].rows(omar, "northside")) == {review}
        assert abouts["time_entry"].rows(omar, "northside").count() == 1
        assert rows_of("client", omar) == {"Acme"} and rows_of("client", tess) == {"Acme", "Bolt"}
        assert rows_of("client", gina) == set()
        assert {contact.name for contact in abouts["client_contact"].rows(omar, "northside")} == {"Cleo Park"}
        assert rows_of("client", tess, "southside") == set()

    def test_who_can_open_a_record_agrees_with_what_they_see(self, ws, tess, omar, gina, web, shop, acme, item):
        records = {
            "work_item": item,
            "request": add_request(web, acme),
            "review": add_review(share(add_item(shop), acme)),
            "project": shop,
            "client": acme,
            "client_contact": acme.contacts.get(),
        }
        # A workspace admin who is only a guest in the project is still on the team
        ProjectMember.objects.filter(project=web, member=tess).update(role=5)
        for key, record in records.items():
            about = parts.abouts("northside")[key]
            can_open = about.readers(record, [user.id for user in (tess, omar, gina)], "northside")
            for user in (tess, omar, gina):
                assert (user.id in can_open) == about.rows(user, "northside").filter(pk=record.pk).exists(), (key, user)


class TestCompare:
    @pytest.fixture
    def urgent(self, ws, web, omar, tess):
        item = add_item(
            web, "Homepage hero", "Doing", people=[omar, tess], priority="urgent", target_date=TODAY - timedelta(days=2)
        )
        self.label = Label.objects.create(name="Design", project=web, workspace=ws)
        self.module = Module.objects.create(name="Launch", project=web, workspace=ws)
        IssueLabel.objects.create(issue=item, label=self.label, project=web)
        ModuleIssue.objects.create(issue=item, module=self.module, project=web)
        return item

    @pytest.mark.parametrize(
        "field, op, value, expected",
        [
            ("name", "is", "homepage hero", True),
            ("name", "is_not", "Homepage", True),
            ("name", "contains", "HERO", True),
            ("name", "contains", "footer", False),
            ("name", "not_empty", None, True),
            ("priority", "is", ["high", "urgent"], True),
            ("priority", "is_not", ["urgent"], False),
            ("state_group", "is", ["started"], True),
            ("state_group", "is_not", ["started", "completed"], False),
            ("due_date", "is", "2026-12-21", True),
            ("due_date", "less", {"days": 0}, True),
            ("due_date", "more", {"days": -2}, False),
            ("due_date", "more", {"days": -3}, True),
            ("due_date", "is_not", "2026-12-21", False),
            ("due_date", "empty", None, False),
            ("start_date", "empty", None, True),
            ("start_date", "not_empty", None, False),
            ("start_date", "is_not", "2026-12-21", True),
            ("completed_at", "empty", None, True),
            ("is_late", "is", True, True),
            ("is_late", "is", False, False),
            ("is_shared", "is", False, True),
            ("client", "empty", None, True),
        ],
    )
    def test_fields_of_a_work_item(self, matches, urgent, field, op, value, expected):
        assert matches(urgent, when(field, op, value)) is expected

    def test_things_with_an_id(self, matches, urgent, web, shop, omar, tess, gina):
        doing, done = state(web, "Doing"), state(web, "Done")
        yes = [
            when("project", "is", [str(web.id), str(shop.id)]),
            when("project", "is_not", [str(shop.id)]),
            when("state", "is", [str(doing.id)]),
            when("state", "is_not", [str(done.id)]),
            when("person", "is", [str(omar.id)]),
            when("person", "not_empty"),
            when("person", "is_not", [str(gina.id)]),
            when("label", "is", [str(self.label.id)]),
            when("module", "is", [str(self.module.id)]),
            when("made_by", "empty"),
        ]
        for item in yes:
            assert matches(urgent, item), item
        no = [
            when("project", "is", [str(shop.id)]),
            when("state", "is", [str(done.id)]),
            when("person", "empty"),
            when("label", "is_not", [str(self.label.id)]),
            when("module", "empty"),
        ]
        for item in no:
            assert not matches(urgent, item), item

    def test_person_is_not_with_two_people(self, matches, urgent, omar):
        assert not matches(urgent, when("person", "is_not", [str(omar.id)]))

    def test_someone_who_was_taken_off_does_not_count(self, matches, urgent, omar):
        urgent.issue_assignee.filter(assignee=omar).delete()
        assert not matches(urgent, when("person", "is", [str(omar.id)]))

    def test_finished_work_is_not_late(self, matches, web):
        done = add_item(web, state_name="Done", target_date=TODAY - timedelta(days=9))
        assert matches(done, when("is_late", "is", False))
        assert matches(add_item(web, "No date"), when("is_late", "is", False))

    def test_days_follow_the_workspace(self, matches, ws, web):
        ws.timezone = "Pacific/Auckland"
        ws.save()
        item = add_item(web, target_date=TODAY)
        # It's already the 23rd at 23:00 there
        type(item).objects.filter(pk=item.pk).update(created_at=datetime(2026, 12, 22, 12, tzinfo=ZoneInfo("UTC")))
        item.refresh_from_db()
        assert matches(item, when("created_at", "is", "2026-12-23"))
        assert matches(item, when("created_at", "more", "2026-12-22"), when("created_at", "less", "2026-12-24"))
        assert matches(item, when("due_date", "is", {"days": 0}))


class TestClients:
    def test_is_not_matches_empty(self, matches, item, bolt):
        assert matches(item, when("client", "is_not", [str(bolt.id)]))

    def test_client_of_the_only_client_project(self, matches, item, acme, bolt):
        assert matches(item, when("client", "is", [str(acme.id)]))
        assert not matches(item, when("client", "is_not", [str(acme.id)]))
        assert not matches(item, when("client", "empty"))

    def test_work_given_to_another_client(self, matches, ws, item, web, acme, bolt):
        share(item, bolt)
        assert matches(item, when("client", "is", [str(bolt.id)])) and matches(item, when("is_shared", "is", True))
        assert not matches(item, when("client", "is", [str(acme.id)]))

    def test_two_clients_in_one_project(self, matches, ws, item, web, acme):
        add_client(ws, "Dune", web)
        assert matches(item, when("client", "empty")) and not matches(item, when("client", "is", [str(acme.id)]))

    def test_client_of_projects_people_and_hours(self, matches, ws, web, shop, acme, bolt, omar):
        Project.objects.filter(pk=web.pk).update(project_lead=omar)
        web.refresh_from_db()
        assert matches(web, when("client", "is", [str(acme.id)]), about="project")
        assert matches(web, when("lead", "is", [str(omar.id)]), about="project")
        assert not matches(shop, when("client", "is", [str(acme.id)]), about="project")
        assert matches(acme, when("project", "is", [str(web.id)]), when("client", "is", [str(acme.id)]), about="client")
        contact = acme.contacts.get()
        assert matches(
            contact, when("client", "is", [str(acme.id)]), when("name", "contains", "cleo"), about="client_contact"
        )
        entry = TimeEntry.objects.create(project=web, user=omar, work_item="WEB-9 Gone", date=TODAY, minutes=90)
        for condition in (
            when("client", "is", [str(acme.id)]),
            when("minutes", "more", 89),
            when("minutes", "less", 91),
            when("minutes", "is", 90),
            when("person", "is", [str(omar.id)]),
            when("date", "is", {"days": 0}),
            when("is_billable", "is", True),
        ):
            assert matches(entry, condition, about="time_entry"), condition

    def test_health_is_the_newest_update(self, matches, web, tess):
        assert matches(web, when("health", "empty"), about="project")
        for health in ("on_track", "at_risk"):
            ProjectUpdate.objects.create(project=web, author=tess, health=health, text="x")
        assert matches(web, when("health", "is", ["at_risk"]), when("last_update", "not_empty"), about="project")
        assert not matches(web, when("health", "is", ["on_track"]), about="project")

    def test_requests_and_reviews(self, matches, web, acme, omar):
        request = add_request(web, acme, request_type_name="Landing page")
        assert matches(request, when("request_type", "contains", "landing"), about="request")
        assert matches(request, when("client", "is", [str(acme.id)]), when("person", "empty"), about="request")
        review = add_review(share(add_item(web, people=[omar]), acme), version=3)
        assert matches(review, when("version", "more", 2), when("person", "is", [str(omar.id)]), about="review")
        assert matches(review, when("name", "is", "Homepage"), when("project", "is", [str(web.id)]), about="review")


class TestGroups:
    def test_two_levels(self, matches, item, acme, bolt):
        inner = only(when("client", "is", [str(bolt.id)]), when("priority", "is", ["none"]), join="any")
        assert matches(item, when("name", "is", "Homepage"), inner)
        assert not matches(item, when("name", "is", "Footer"), inner)
        assert matches(item, when("name", "is", "Footer"), inner, join="any")

    def test_nothing_asked_is_true(self, matches, item):
        assert matches(item)

    def test_the_reason_names_the_first_part_that_is_false(self, ctx, item, acme, bolt):
        about = parts.abouts("northside")["work_item"]
        context = ctx()
        group = only(when("name", "is", "Homepage"), when("client", "is_not", [str(acme.id)]))
        assert check(group, about, context, item).reason == {
            "code": "condition",
            "params": {"field": "client", "value": "Acme"},
        }
        group = only(when("priority", "is", ["high"]), when("client", "is", [str(bolt.id)]), join="any")
        assert check(group, about, context, item).reason == {"code": "none_true", "params": {}}

    def test_one_query_for_one_record(self, ctx, item, acme, tess, django_assert_num_queries):
        about = parts.abouts("northside")["work_item"]
        context = ctx()
        context.clients, context.rows(about)
        group = only(
            when("client", "is", [str(acme.id)]),
            when("person", "is_not", [str(tess.id)]),
            only(when("priority", "is", ["high"]), when("is_late", "is", False), join="any"),
        )
        with django_assert_num_queries(1):
            assert check(group, about, context, item).matches


class TestWhatChanged:
    def test_changed_from_and_to(self, matches, web, item, omar):
        todo, done = state(web, "Todo"), state(web, "Done")
        changes = event_changes(
            event(
                "work_item",
                "updated",
                item,
                changes=[
                    ("state", {"id": str(todo.id), "name": "Todo"}, {"id": str(done.id), "name": "Done"}),
                    ("assignees", "", {"id": str(omar.id), "name": "omar"}),
                    ("priority", "low", "high"),
                ],
            )
        )
        yes = [
            when("state", "changed_to", [str(done.id)]),
            when("state", "changed_from", [str(todo.id)]),
            when("state_group", "changed_to", ["completed"]),
            when("state_group", "changed_from", ["unstarted"]),
            when("person", "changed_to", [str(omar.id)]),
            when("priority", "changed_to", ["high", "urgent"]),
        ]
        no = [
            when("state", "changed_from", [str(done.id)]),
            when("person", "changed_from", [str(omar.id)]),
            when("priority", "changed_from", ["high"]),
            when("label", "changed_to", [str(omar.id)]),
        ]
        assert all(matches(item, condition, changes=changes) for condition in yes)
        assert not any(matches(item, condition, changes=changes) for condition in no)

    def test_names_of_the_history_are_understood(self, item):
        changes = [("state_id", "a", "b"), ("target_date", None, "2027-01-01"), ("label_ids", ["x"], ["x", "y"])]
        assert event_changes(event("work_item", "updated", item, changes=changes)) == [
            {"field": "state", "old": "a", "new": "b"},
            {"field": "due_date", "old": None, "new": "2027-01-01"},
            {"field": "label", "old": ["x"], "new": ["x", "y"]},
        ]

    def test_amounts_are_dropped(self, item):
        sent = event("work_item", "updated", item, changes=[("price", 1, 2)])
        sent["changes"][0]["is_money"] = True
        assert event_changes(sent) == []


class TestTriggers:
    def find(self, key, ctx, sent):
        return parts.triggers("northside")[key].find(sent, event_changes(sent), ctx())

    def test_requests(self, ctx, web, acme, item):
        request = add_request(web, acme)
        issue = request.issue
        accepted = event("request", "updated", request, changes=[("status", "waiting", "accepted")])
        declined = event("request", "updated", request, changes=[("status", "waiting", "declined")])
        assert self.find("request.accepted", ctx, accepted)[0] == str(request.id)
        assert self.find("request.accepted", ctx, declined) is None
        assert self.find("request.declined", ctx, declined)[0] == str(request.id)

        doing, done = state(web, "Doing"), state(web, "Done")
        finished = [("state", str(doing.id), str(done.id))]
        assert self.find("request.finished", ctx, event("work_item", "updated", issue, changes=finished))[0] == str(
            request.id
        )
        # Work the team made isn't a request, and a new name finishes nothing
        share(item, acme)
        assert self.find("request.finished", ctx, event("work_item", "updated", item, changes=finished)) is None
        renamed = event("work_item", "updated", issue, changes=[("name", "a", "b")])
        assert self.find("request.finished", ctx, renamed) is None

    def test_reviews(self, ctx, web, acme, item):
        review = add_review(share(item, acme))
        approved = event("review", "answered", review, changes=[("decision", "", "approved")])
        assert self.find("review.approved", ctx, approved)[0] == str(review.id)
        assert self.find("review.changes", ctx, approved) is None

    def test_health_only_counts_when_it_is_another(self, ctx, web, tess):
        def post(health):
            update = ProjectUpdate.objects.create(project=web, author=tess, health=health, text="x")
            return self.find("project.health_changed", ctx, event("project_update", "created", update))

        assert post("on_track") == (str(web.id), [{"field": "health", "old": None, "new": "on_track"}])
        assert post("on_track") is None
        assert post("off_track") == (str(web.id), [{"field": "health", "old": "on_track", "new": "off_track"}])

    @pytest.mark.parametrize(
        "days_ago, group, late", [(2, "Todo", True), (3, "Doing", True), (1, "Todo", False), (5, "Done", False)]
    )
    def test_late_by_some_days(self, ctx, web, days_ago, group, late):
        item = add_item(web, state_name=group, target_date=TODAY - timedelta(days=days_ago))
        about = parts.abouts("northside")["work_item"]
        over = parts.triggers("northside")["work_item.late"].over({"days": 2}, ctx())
        rows = about.rows(ctx().owner, "northside")
        assert (item in rows.filter(over)) is late and (item in rows.filter(~over)) is not late

    def test_waiting_ends_with_an_answer(self, ctx, web, acme, item):
        abouts, triggers = parts.abouts("northside"), parts.triggers("northside")
        rows = abouts["review"].rows(ctx().owner, "northside")
        over = triggers["review.waits"].over({"days": 3}, ctx())
        review = add_review(share(item, acme), created_at=NOW - timedelta(hours=73))
        assert review in rows.filter(over)
        type(review).objects.update(created_at=NOW - timedelta(hours=71))
        assert review not in rows.filter(over)
        type(review).objects.update(created_at=NOW - timedelta(days=9), decision="approved")
        assert review not in rows.filter(over) and review in rows.filter(~over)

        request = add_request(web, acme)
        type(request).objects.filter(pk=request.pk).update(created_at=NOW - timedelta(days=4))
        rows = abouts["request"].rows(ctx().owner, "northside")
        over = triggers["request.waits"].over({"days": 3}, ctx())
        assert request in rows.filter(over)
        IntakeIssue.objects.filter(issue=request.issue).update(status=1)
        assert request not in rows.filter(over)


class FakePart:
    """What another module adds: one file, and nothing else changes."""

    class Budgets(About):
        key, module = "project", "budgets"
        fields = [Field("margin", "number", "sort_order", is_money=True)]
        words = [Word("margin", lambda record, ctx: "12", is_money=True)]

    abouts = [type("BudgetAbout", (Budgets,), {"key": "budget"})()]
    triggers = [Trigger("budget.finished", "budget", listens=(("budget", "finished"),))]
    recipes = []


def test_a_new_module_is_one_file(monkeypatch):
    monkeypatch.setattr(parts, "PARTS", [*parts.PARTS, "plane.tests.contract.app.automations.test_conditions.FakePart"])
    monkeypatch.setattr(parts, "modules_on", lambda slug: {"projects", "budgets", "automations"})
    assert "budget.finished" in parts.triggers("northside") and "budget" in parts.abouts("northside")
    assert [trigger.key for trigger in parts.listening("budget", "finished")] == ["budget.finished"]
    monkeypatch.setattr(parts, "modules_on", lambda slug: {"projects", "automations"})
    assert "budget.finished" not in parts.triggers("northside") and "request.created" not in parts.triggers("northside")
    assert "work_item.created" in parts.triggers("northside")
