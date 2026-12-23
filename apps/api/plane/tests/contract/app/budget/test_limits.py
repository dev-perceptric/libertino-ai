# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""When a line is nearly or completely used up: who hears about it, and what happens with new time."""

from threading import Barrier, Thread
from unittest import mock
from uuid import UUID

import pytest
from django.core import mail
from django.db import connections
from django.utils import timezone

from plane.bgtasks.budget_task import check_budget
from plane.bgtasks.event_task import publish_event
from plane.celery import app
from plane.db.models import (
    BudgetPeriod,
    BudgetWarning,
    ClientContact,
    Notification,
    NotificationSwitch,
    TimeEntry,
    Timer,
)
from plane.tests.contract.app.budget.conftest import HOUR, Person
from plane.tests.factories import UserFactory
from plane.utils.budget_limits import level_of, split_at
from plane.utils.modules import turn_off, turn_on

pytestmark = [pytest.mark.contract, pytest.mark.django_db]

DESIGN = {"name": "Design", "quantity": "40", "price": "100"}


@pytest.fixture
def eager(monkeypatch):
    """Background tasks run right away, and emails stay in the outbox."""
    monkeypatch.setattr(app.conf, "task_always_eager", True)
    config = ("localhost", "", "", "25", "0", "0", "Libertino <hello@libertino.test>")
    monkeypatch.setattr("plane.bgtasks.client_portal_task.get_email_configuration", lambda: config)
    outbox = "django.core.mail.backends.locmem.EmailBackend"
    monkeypatch.setattr("plane.bgtasks.client_portal_task.get_connection", lambda **_: mail.get_connection(outbox))


@pytest.fixture
def check(eager, django_capture_on_commit_callbacks):
    """What happens after a change is saved. Answers the new messages in the app, and the emails."""

    def run(budget):
        seen = set(Notification.objects.values_list("id", flat=True))
        mail.outbox.clear()
        with django_capture_on_commit_callbacks(execute=True):
            check_budget(budget["id"])
        messages = Notification.objects.exclude(id__in=seen).order_by("created_at")
        return [message.data for message in messages], [(email.to[0], email.subject) for email in mail.outbox]

    return run


@pytest.fixture
def budget(admin, web, bakery):
    return admin.make_budget([DESIGN], project_id=str(web.id))


def _use(item, budget, hours, date="2026-12-10", line=0):
    """Make the time on a line exactly this much on this day, straight in the database."""
    line_id = budget["lines"][line]["id"]
    minutes = round(hours * HOUR)
    TimeEntry.objects.filter(service_id=line_id, date=date).delete()
    if minutes:
        TimeEntry.objects.create(
            **{"workspace": item.workspace, "project": item.project, "issue": item, "work_item": "WEB-1 Homepage"},
            **{"user": item.workspace.owner, "date": date, "service_id": line_id},
            **{"minutes": minutes, "billable_minutes": minutes},
        )


def _keys(messages):
    return [message["text_key"].rsplit(".", 1)[-1] for message in messages]


@pytest.mark.parametrize(
    ("used", "available", "level"),
    [
        *((0, 2400, 0), (1919, 2400, 0), (1920, 2400, 1), (2399, 2400, 1), (2400, 2400, 2), (9999, 2400, 2)),
        *((0, 0, 0), (1, 0, 2), (500, None, 0)),
    ],
)
def test_levels(used, available, level):
    assert level_of(used, available, 80, 100) == level


class TestTheOwnerHears:
    def test_each_level_once(self, item, budget, check):
        for hours, expected in (
            (31 + 59 / 60, []),
            (32, ["first"]),
            (33, []),
            (40, ["second"]),
            (44, []),
            # The second is ready again, and the first was never left
            (36, []),
            (40, ["second"]),
            (20, []),
            # Both at once: only the higher one
            (44, ["second"]),
            (33, []),
            (20, []),
            (32, ["first"]),
        ):
            _use(item, budget, hours)
            assert _keys(check(budget)[0]) == expected, hours

    def test_the_texts(self, ws, web, item, budget, check):
        _use(item, budget, 32)
        [message], emails = check(budget)
        assert message == {
            "text_key": "budget_limits.notify.first",
            "params": {"line": "Design", "budget": "Website", "percent": 80},
            "url": f"/northside/budgets/{budget['id']}/",
        }
        assert emails == [(ws.owner.email, "Design is 80% used (Website)")]
        assert "That's 32h of 40h. People can keep logging time on it." in mail.outbox[0].body.replace("\n", " ")
        assert "Open the budget" in mail.outbox[0].body
        row = Notification.objects.get()
        assert (row.sender, row.entity_name, row.project_id) == ("module:budgets", "budget", web.id)
        _use(item, budget, 41)
        assert check(budget)[1] == [(ws.owner.email, "Design is used up (Website)")]
        assert "That's 41h of 40h." in mail.outbox[0].body

    @pytest.mark.parametrize(
        ("rule", "text"),
        [
            ("ask", "People are asked before they go past it."),
            ("stop", "New time is refused once it's used up."),
        ],
    )
    def test_the_email_says_what_happens_next(self, admin, web, bakery, item, check, rule, text):
        budget = admin.make_budget([{**DESIGN, "when_used_up": rule}], project_id=str(web.id))
        _use(item, budget, 32)
        check(budget)
        assert text in mail.outbox[0].body.replace("\n", " ")

    def test_an_owner_who_logs_it_themselves_hears_it(self, admin, item, budget, check):
        for day in ("2026-12-08", "2026-12-09"):
            admin.logged(item, minutes=20 * HOUR, date=day)
        assert _keys(check(budget)[0]) == ["second"]

    def test_other_percentages(self, admin, item, budget, check):
        admin.ok("patch", f"budgets/{budget['id']}/", {"warn_first": 50, "warn_second": 150})
        _use(item, budget, 20)
        assert check(budget)[0][0]["params"]["percent"] == 50
        _use(item, budget, 60)
        [message], [(_, subject)] = check(budget)
        assert (message["text_key"], message["params"]["percent"]) == ("budget_limits.notify.first", 150)
        assert subject == "Design is 150% used (Website)"

    def test_without_an_owner_the_admins_hear(self, admin, person, item, budget, check, ws):
        person(money="all")
        second_admin = person(role=20, name="Ada")
        admin.ok("patch", f"budgets/{budget['id']}/", {"owner_id": None})
        _use(item, budget, 32)
        check(budget)
        receivers = set(Notification.objects.values_list("receiver_id", flat=True))
        assert receivers == {ws.owner.id, second_admin.user.id}

    def test_it_counts_what_the_bar_counts(self, admin, web, bakery, item, check):
        lines = [DESIGN, {"name": "Logo", "billing": "fixed", "price": "500", "unit": "piece", "planned_minutes": 600}]
        budget = admin.make_budget([*lines, {"name": "Open", "price": "90"}], project_id=str(web.id))
        _use(item, budget, 40)
        TimeEntry.objects.update(billable_minutes=60)
        _use(item, budget, 10, line=1)
        TimeEntry.objects.filter(service_id=budget["lines"][1]["id"]).update(billable_minutes=0)
        _use(item, budget, 500, line=2)
        assert [message["params"]["line"] for message in check(budget)[0]] == ["Logo"]

    def test_no_amount_in_any_message(self, admin, item, budget, check, person, web):
        """The owner may not see money, and still looks after the hours."""
        omar = person(projects=[web])
        admin.ok("patch", f"budgets/{budget['id']}/", {"owner_id": str(omar.user.id)})
        _use(item, budget, 32)
        [message], emails = check(budget)
        assert emails[0][0] == omar.user.email
        for text in (str(message), mail.outbox[0].body, str(mail.outbox[0].alternatives)):
            assert not [amount for amount in ("4000", "3200", "USD", "$100") if amount in text]

    def test_switched_off_messages(self, ws, admin, item, budget, check):
        assert "budgets" in str(admin.ok("get", "notification-switches/"))
        NotificationSwitch.objects.create(workspace=ws, user=ws.owner, module="budgets", in_app=False, email=True)
        _use(item, budget, 32)
        messages, emails = check(budget)
        assert (messages, len(emails)) == ([], 1)

    def test_nobody_hears_when_it_does_not_matter(self, ws, admin, item, budget, bakery, check):
        _use(item, budget, 40)
        turn_off(ws, "budgets")
        assert check(budget) == ([], [])
        turn_on(ws, "budgets")
        bakery.archived_at = timezone.now()
        bakery.save()
        assert check(budget) == ([], [])
        bakery.archived_at = None
        bakery.save()
        admin.ok("patch", f"budgets/{budget['id']}/", {"state": "finished"})
        assert check(budget) == ([], [])
        admin.ok("patch", f"budgets/{budget['id']}/", {"state": "active"})
        assert _keys(check(budget)[0]) == ["second"]
        admin.ok("delete", f"budgets/{budget['id']}/")
        assert check(budget) == ([], [])


class TestMonths:
    @pytest.fixture
    def plan(self, admin, web, bakery, clock):
        clock("2026-06-10")
        line = {**DESIGN, "unused": "roll_over"}
        plan = admin.make_retainer([line], project_id=str(web.id), closes_after_days=20)
        clock("2026-07-05")
        admin.ok("post", f"budgets/{plan['id']}/periods/")
        return plan

    def test_rolled_hours_raise_the_limit(self, item, plan, check):
        _use(item, plan, 30, "2026-06-05")
        _use(item, plan, 39, "2026-07-02")
        assert check(plan) == ([], [])
        _use(item, plan, 40, "2026-07-02")
        [message], [(_, subject)] = check(plan)
        assert message["params"]["percent"] == 80
        assert subject == "Design is 80% used for July 2026 (Care plan)"
        july = BudgetPeriod.objects.get(starts_on="2026-07-01")
        assert message == {
            "text_key": "budget_limits.notify.first_in",
            "params": {
                **{"line": "Design", "budget": "Care plan", "percent": 80},
                **{"starts_on": "2026-07-01", "ends_on": "2026-07-31", "every": "month"},
            },
            "url": f"/northside/budgets/{plan['id']}/?period={july.id}",
        }
        assert "That's 40h of 50h for July 2026." in mail.outbox[0].body.replace("\n", " ")

    def test_late_time_in_june_warns_about_june(self, item, plan, check):
        _use(item, plan, 40, "2026-06-05")
        [message], [(_, subject)] = check(plan)
        june = BudgetPeriod.objects.get(starts_on="2026-06-01")
        assert (message["text_key"], message["url"]) == (
            *("budget_limits.notify.second_in", f"/northside/budgets/{plan['id']}/?period={june.id}"),
        )
        assert subject == "Design is used up for June 2026 (Care plan)"
        assert f"?period={june.id}" in str(mail.outbox[0].alternatives)
        assert "for June 2026" in mail.outbox[0].body.replace("\n", " ")

    def test_no_message_about_closed_months(self, item, plan, check):
        BudgetPeriod.objects.filter(starts_on="2026-06-01").update(state="closed")
        _use(item, plan, 40, "2026-06-05")
        assert check(plan) == ([], [])


class TestTheClientHears:
    @pytest.fixture
    def cleo(self, bakery):
        user = UserFactory(first_name="Cleo", email="cleo@example.com")
        for email in ("cleo@example.com", "other@example.com"):
            ClientContact.objects.create(company=bakery, email=email, user=user, invited_at=timezone.now())
        # Saved or invited, and never joined
        ClientContact.objects.create(company=bakery, email="saved@example.com")
        ClientContact.objects.create(company=bakery, email="invited@example.com", invited_at=timezone.now())
        return user

    def _to_client(self, check, budget):
        return [subject for to, subject in check(budget)[1] if to.endswith("@example.com") and to.startswith("cleo")]

    def test_a_one_off_budget(self, admin, web, item, cleo, check):
        fields = {"client_sees": "hours", "tells_client": True}
        budget = admin.make_budget([DESIGN], project_id=str(web.id), **fields)
        _use(item, budget, 32)
        emails = check(budget)[1]
        assert sorted(to for to, _ in emails) == sorted([admin.user.email, "cleo@example.com"])
        assert "You've used 80% of your hours on Website" in dict(emails)["cleo@example.com"]
        [email] = [email for email in mail.outbox if email.to == ["cleo@example.com"]]
        body = email.body.replace("\n", " ")
        assert "That's 32h of 40h. The portal shows what they went to." in body
        assert f"/portal/northside/budget/{budget['id']}/" in str(email.alternatives)
        assert self._to_client(check, budget) == []
        _use(item, budget, 40)
        assert self._to_client(check, budget) == ["You've used all your hours on Website"]

    def test_hours_without_an_end_stay_out(self, admin, web, item, cleo, check):
        lines = [DESIGN, {"name": "Support", "price": "90"}]
        budget = admin.make_budget(lines, project_id=str(web.id), client_sees="hours", tells_client=True)
        _use(item, budget, 35, line=1)
        _use(item, budget, 31)
        assert self._to_client(check, budget) == []
        _use(item, budget, 32)
        assert self._to_client(check, budget) == ["You've used 80% of your hours on Website"]
        [email] = [email for email in mail.outbox if email.to == ["cleo@example.com"]]
        assert "That's 32h of 40h." in email.body.replace("\n", " ")

    def test_extra_hours_do_not_fill_another_line(self, admin, web, item, cleo, check):
        """The same numbers as on their page: 40h of 60h, and 8h on top."""
        lines = [DESIGN, {**DESIGN, "name": "Copy", "quantity": "20"}]
        budget = admin.make_budget(lines, project_id=str(web.id), client_sees="hours", tells_client=True)
        _use(item, budget, 48)
        assert self._to_client(check, budget) == []

    def test_a_month_of_a_retainer(self, admin, web, item, cleo, check, clock):
        clock("2026-06-10")
        lines = [DESIGN, {**DESIGN, "name": "Copy", "quantity": "10"}]
        fields = {"client_sees": "money", "tells_client": True}
        plan = admin.make_retainer(lines, project_id=str(web.id), **fields)
        # All of one line, and 60% of everything
        _use(item, plan, 10, "2026-06-02", line=1)
        _use(item, plan, 20, "2026-06-03")
        assert self._to_client(check, plan) == []
        _use(item, plan, 30, "2026-06-03")
        assert self._to_client(check, plan) == ["You've used 80% of your hours for June 2026"]
        text = str([(email.body, email.alternatives) for email in mail.outbox])
        assert "5000" not in text and "4000" not in text

    @pytest.mark.parametrize(
        "fields",
        [
            {"client_sees": "nothing", "tells_client": True},
            {"client_sees": "hours", "tells_client": False},
        ],
    )
    def test_the_client_only_hears_when_they_see_hours(self, admin, web, item, cleo, check, fields):
        budget = admin.make_budget([DESIGN], project_id=str(web.id), **fields)
        _use(item, budget, 40)
        assert self._to_client(check, budget) == []

    def test_another_client_hears_nothing(self, admin, web, make_client, item, cleo, check):
        other = make_client("Harbor")
        user = UserFactory(first_name="Hank", email="hank@example.com")
        ClientContact.objects.create(company=other, email=user.email, user=user, invited_at=timezone.now())
        budget = admin.make_budget([DESIGN], project_id=str(web.id), client_sees="hours", tells_client=True)
        _use(item, budget, 40)
        assert user.email not in [to for to, _ in check(budget)[1]]
        assert not Notification.objects.exclude(receiver=admin.user).exists()

    def test_given_away_hours_never_pass_100_for_the_client(self, admin, web, item, cleo, check, clock):
        clock("2026-06-10")
        fields = {"client_sees": "hours", "tells_client": True}
        plan = admin.make_retainer([DESIGN], project_id=str(web.id), **fields)
        _use(item, plan, 47, "2026-06-03")
        assert self._to_client(check, plan) == ["You've used all your hours for June 2026"]
        [email] = [email for email in mail.outbox if email.to == ["cleo@example.com"]]
        assert "40h of 40h" in email.body and "47h" not in str(email.alternatives)

    def test_a_fixed_price_says_nothing(self, admin, web, item, cleo, check):
        line = {"name": "Logo", "billing": "fixed", "price": "500", "unit": "piece", "planned_minutes": 600}
        fields = {"client_sees": "hours", "tells_client": True}
        budget = admin.make_budget([line], project_id=str(web.id), **fields)
        _use(item, budget, 10)
        assert self._to_client(check, budget) == []


@pytest.fixture
def looked(django_capture_on_commit_callbacks):
    """The budgets that get a look after a change."""

    def run(change):
        with mock.patch.object(check_budget, "delay") as delay, django_capture_on_commit_callbacks(execute=True):
            change()
        return {call.args[0] for call in delay.call_args_list}

    return run


def test_every_change_gets_a_look(admin, web, bakery, item, clock, looked):
    clock("2026-06-10")
    plan = admin.make_retainer([DESIGN], project_id=str(web.id))
    other = admin.make_budget([DESIGN], client_id=str(bakery.id))
    both, only = {plan["id"], other["id"]}, {plan["id"]}
    line, path = plan["lines"][0], f"budgets/{plan['id']}/"
    logged = []
    assert looked(lambda: logged.append(admin.logged(item, date="2026-06-05"))) == only
    entry = f"time/entries/{logged[0]['id']}/"
    assert looked(lambda: admin.ok("patch", entry, {"service_id": other["lines"][0]["id"]})) == both
    assert looked(lambda: admin.ok("patch", entry, {"service_id": None})) == {other["id"]}
    place = {"service_id": line["id"], "entry_ids": [logged[0]["id"]]}
    assert looked(lambda: admin.ok("post", f"{path}unplaced/", place)) == only
    assert looked(lambda: admin.ok("delete", entry)) == only
    correction = f"{path}periods/{plan['period']['id']}/lines/{line['id']}/correction/"
    assert looked(lambda: admin.ok("put", correction, {"minutes": 60, "note": "x"})) == only
    assert looked(lambda: admin.ok("delete", correction)) == only
    change = {"version": line["version"], "quantity": "41"}
    assert looked(lambda: admin.ok("patch", f"{path}lines/{line['id']}/", change)) == only
    assert looked(lambda: admin.ok("patch", path, {"warn_first": 70})) == only


@pytest.mark.django_db(transaction=True)
def test_two_checks_at_once_send_one(admin, web, bakery, item, eager):
    budget = admin.make_budget([DESIGN], project_id=str(web.id))
    _use(item, budget, 32)
    Notification.objects.all().delete()
    BudgetWarning.objects.all().delete()
    start = Barrier(3)

    def run():
        start.wait()
        check_budget(budget["id"])
        connections.close_all()

    with mock.patch("plane.bgtasks.budget_task.log_exception") as failed:
        threads = [Thread(target=run) for _ in range(3)]
        for thread in threads:
            thread.start()
        for thread in threads:
            thread.join()
    # They waited for each other, so none of them failed either
    assert (Notification.objects.count(), failed.call_count) == (1, 0)


class TestSplitting:
    @pytest.mark.parametrize(
        ("minutes", "billed", "left", "first", "second"),
        [
            (180, 180, 75, (75, 75), (105, 105)),
            (120, 90, 60, (80, 60), (40, 30)),
            # A minute each at least
            (2, 90, 1, (1, 1), (1, 89)),
        ],
    )
    def test_the_parts(self, minutes, billed, left, first, second):
        assert split_at(minutes, billed, left) == (first, second)


@pytest.fixture
def make_line(admin, web, bakery, item):
    """A budget with one line of 40 hours, and this much left on it."""

    def make(rule, left_minutes, **fields):
        budget = admin.make_budget([{**DESIGN, "when_used_up": rule, **fields}], project_id=str(web.id))
        _use(item, budget, 40 - left_minutes / HOUR, "2026-12-01")
        return budget

    return make


def _used_up(can_go_on, left, error):
    return {
        **{"code": "used_up", "error": error, "can_go_on": can_go_on},
        **{"line_name": "Design", "left_minutes": left},
    }


class TestNewTime:
    def test_exactly_full_is_fine_and_a_minute_more_is_not(self, admin, item, make_line):
        make_line("stop", 75)
        answer = admin.log(item, minutes=180)
        assert answer.status_code == 409
        assert answer.json() == _used_up(False, 75, "Design has 1h 15m left, and this is 3h.")
        assert TimeEntry.objects.count() == 1
        assert admin.log(item, minutes=75).status_code == 201
        answer = admin.log(item, minutes=1)
        assert answer.json() == _used_up(False, 0, "Design is used up, and this is 1m.")

    def test_ask_first(self, admin, item, make_line):
        budget = make_line("ask", 75)
        assert admin.log(item, minutes=180).json()["can_go_on"] is True
        assert admin.log(item, minutes=180, is_confirmed=True).status_code == 201
        assert admin.budget(budget)["left_minutes"] == -105

    def test_a_yes_changes_nothing_under_stop(self, admin, item, make_line):
        make_line("stop", 75)
        assert admin.log(item, minutes=180, is_confirmed=True).status_code == 409

    def test_telling_never_asks(self, admin, item, make_line):
        budget = make_line("tell", 75)
        assert admin.log(item, minutes=180, split=True).status_code == 201
        assert admin.budget(budget)["left_minutes"] == -105

    def test_without_a_line(self, admin, item, make_line):
        make_line("stop", 75)
        assert admin.logged(item, minutes=180, service_id=None)["service_id"] is None

    def test_a_line_that_is_over_can_still_be_corrected(self, admin, item, make_line):
        budget = make_line("tell", 5 * HOUR)
        entry = admin.logged(item, minutes=10 * HOUR)
        line = budget["lines"][0]
        path = f"budgets/{budget['id']}/lines/{line['id']}/"
        admin.ok("patch", path, {"version": line["version"], "when_used_up": "stop"})
        path = f"time/entries/{entry['id']}/"
        for change in ({"note": "Icons"}, {"date": "2026-12-09"}, {"minutes": 8 * HOUR}):
            assert admin.call("patch", path, change).status_code == 204, change
        answer = admin.call("patch", path, {"minutes": 9 * HOUR})
        assert (answer.status_code, answer.json()["left_minutes"]) == (409, 5 * HOUR)
        assert TimeEntry.objects.get(pk=entry["id"]).minutes == 8 * HOUR

    def test_not_billed_time_passes_on_an_hours_line(self, admin, item, make_line):
        make_line("stop", 0)
        entry = admin.logged(item, minutes=180, is_billable=False)
        assert entry["service_id"]
        answer = admin.call("patch", f"time/entries/{entry['id']}/", {"is_billable": True})
        assert answer.status_code == 409

    def test_a_line_without_hours_has_no_limit(self, admin, web, bakery, item):
        admin.make_budget([{"name": "Design", "when_used_up": "stop"}], project_id=str(web.id))
        assert admin.log(item, minutes=20 * HOUR).status_code == 201

    def test_each_month_has_its_own_room(self, admin, web, bakery, item, clock):
        clock("2026-06-10")
        line = {**DESIGN, "quantity": "2", "when_used_up": "stop"}
        admin.make_retainer([line], project_id=str(web.id), closes_after_days=60)
        june = admin.logged(item, minutes=120, date="2026-06-02")
        clock("2026-07-02")
        assert admin.log(item, minutes=121, date="2026-07-01").json()["left_minutes"] == 120
        admin.logged(item, minutes=60, date="2026-07-01")
        answer = admin.call("patch", f"time/entries/{june['id']}/", {"date": "2026-07-01"})
        assert (answer.status_code, answer.json()["left_minutes"]) == (409, 60)
        assert str(TimeEntry.objects.get(pk=june["id"]).date) == "2026-06-02"

    def test_a_split_makes_two(self, admin, item, make_line, django_capture_on_commit_callbacks):
        budget = make_line("stop", 75)
        with mock.patch.object(publish_event, "delay") as told, django_capture_on_commit_callbacks(execute=True):
            assert admin.log(item, minutes=180, note="Icons", split=True).status_code == 201
        events = [call.args[0] for call in told.call_args_list]
        assert [event["verb"] for event in events] == ["created", "created"]
        minutes = dict(TimeEntry.objects.values_list("id", "minutes"))
        assert [minutes[UUID(event["record_id"])] for event in events] == [75, 105]
        parts = TimeEntry.objects.filter(date="2026-12-10")
        assert {(part.minutes, part.billable_minutes, bool(part.service_id), part.note) for part in parts} == {
            (75, 75, True, "Icons"),
            (105, 105, False, "Icons"),
        }
        assert {part.user_id for part in parts} == {admin.user.id}
        assert admin.budget(budget)["left_minutes"] == 0
        # Nothing left: all of it goes without a line
        assert admin.log(item, minutes=30, date="2026-12-11", split=True).status_code == 201
        [entry] = TimeEntry.objects.filter(date="2026-12-11")
        assert (entry.minutes, entry.service_id) == (30, None)

    def test_a_split_of_time_that_is_there(self, admin, item, make_line):
        make_line("ask", 75)
        entry = admin.logged(item, minutes=60)
        admin.ok("patch", f"time/entries/{entry['id']}/", {"minutes": 180, "split": True})
        assert sorted(TimeEntry.objects.filter(date="2026-12-10").values_list("minutes", flat=True)) == [75, 105]

    def test_budgets_off_never_asks(self, ws, admin, item, make_line):
        make_line("stop", 0)
        entry = TimeEntry.objects.get()
        turn_off(ws, "budgets")
        assert admin.log(item, minutes=180).status_code == 201
        assert admin.call("patch", f"time/entries/{entry.id}/", {"date": "2026-12-02"}).status_code == 204


class TestTheTimer:
    @pytest.fixture
    def timer(self, admin, item):
        """Three hours on the clock."""

        def start():
            return Timer.objects.create(
                **{"issue": item, "project": item.project, "workspace": item.workspace, "user": admin.user},
                seconds=3 * 3600,
            )

        return start

    def test_the_timer_is_still_there_after_a_refusal(self, admin, make_line, timer):
        make_line("stop", 75)
        timer()
        answer = admin.call("post", "timer/stop/", {"minutes": 180, "date": "2026-12-10"})
        assert (answer.status_code, answer.json()["left_minutes"]) == (409, 75)
        assert admin.ok("get", "timer/")["timer"]["seconds"] == 3 * 3600
        admin.ok("post", "timer/stop/", {"minutes": 180, "date": "2026-12-10", "split": True})
        assert admin.ok("get", "timer/")["timer"] is None
        assert TimeEntry.objects.filter(date="2026-12-10").count() == 2

    @pytest.mark.parametrize(("rule", "without"), [("stop", 105), ("ask", 105), ("tell", 0)])
    def test_starting_another_timer_saves_the_full_one(self, admin, web, make_item, make_line, timer, rule, without):
        make_line(rule, 75)
        timer()
        data = {"issue_id": str(make_item(web).id), "project_id": str(web.id)}
        answer = admin.ok("post", "timer/", {**data, "save_current": True, "date": "2026-12-10"})
        assert answer["saved_without_line_minutes"] == without
        assert answer["full_line"] == ({"name": "Design", "minutes": 75} if without else None)
        minutes = sorted(TimeEntry.objects.filter(date="2026-12-10").values_list("minutes", flat=True))
        assert minutes == ([75, 105] if without else [180])


class TestPlacing:
    def test_placing_too_much(self, admin, web, item, bakery):
        entries = [admin.logged(item, minutes=150, date=f"2026-12-0{day}")["id"] for day in (1, 2)]
        line = {**DESIGN, "quantity": "3", "when_used_up": "stop"}
        budget = admin.make_budget([line], project_id=str(web.id))
        path, data = f"budgets/{budget['id']}/unplaced/", {"service_id": budget["lines"][0]["id"]}
        assert admin.refused("post", path, {**data, "entry_ids": entries}) == (
            "Design has 3h left, and you picked 5h. Pick fewer entries, or add hours to the line first.",
            "entry_ids",
        )
        assert not TimeEntry.objects.filter(service__isnull=False).exists()
        admin.ok("post", path, {**data, "entry_ids": entries[:1]})
        assert admin.budget(budget)["left_minutes"] == 30

    def test_each_month_on_its_own(self, admin, web, item, bakery, clock):
        clock("2026-07-02")
        entries = [
            admin.logged(item, minutes=150, date=day)["id"] for day in ("2026-06-29", "2026-06-30", "2026-07-01")
        ]
        line = {**DESIGN, "quantity": "3", "when_used_up": "stop"}
        plan = admin.make_retainer([line], project_id=str(web.id))
        path, data = f"budgets/{plan['id']}/unplaced/", {"service_id": plan["lines"][0]["id"]}
        assert "you picked 5h" in admin.refused("post", path, {**data, "entry_ids": entries})[0]
        admin.ok("post", path, {**data, "entry_ids": entries[1:]})


@pytest.mark.django_db(transaction=True)
def test_the_last_hour_goes_to_one_person(admin, web, bakery, item, person):
    line = {**DESIGN, "quantity": "1", "when_used_up": "stop"}
    budget = admin.make_budget([line], project_id=str(web.id))
    people = [admin, person(projects=[web])]
    start, answers = Barrier(2), []

    def run(someone):
        start.wait()
        answers.append(someone.log(item, minutes=60).status_code)
        connections.close_all()

    threads = [Thread(target=run, args=(someone,)) for someone in people]
    for thread in threads:
        thread.start()
    for thread in threads:
        thread.join()
    assert sorted(answers) == [201, 409]
    assert Person(admin.user).budget(budget)["left_minutes"] == 0
