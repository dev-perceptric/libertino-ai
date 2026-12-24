# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Questions about work and the team that are answered on their own page."""

from datetime import date, datetime, timedelta, timezone
from uuid import uuid4

import pytest

from plane.db.models import (
    Booking,
    Budget,
    ClientCompany,
    ClientWorkItem,
    Milestone,
    PlanSettings,
    ReviewRound,
    Service,
    State,
    TimeEntry,
    TimeOff,
    TimeOffKind,
    WorkingHours,
    WorkspaceMember,
)
from plane.tests.contract.app.reporting.conftest import HOUR
from plane.utils.modules import turn_off, turn_on
from plane.utils.reporting.query import Reader

pytestmark = [pytest.mark.contract, pytest.mark.django_db]

QUESTIONS = "reports/questions/"
MONTH = "period=custom&start=2026-12-01&end=2026-12-31"


def dec(day):
    return date(2026, 12, day)


@pytest.fixture(autouse=True)
def _on(ws):
    turn_on(ws, "clients")
    turn_on(ws, "time")
    # Everyone works 8 hours, Monday to Friday
    WorkingHours.objects.create(workspace=ws, minutes=[480] * 5 + [0, 0], starts_on=date(2020, 1, 1))


@pytest.fixture
def joined(ws):
    """People who were on the team long before."""

    def back(*people, on=datetime(2026, 1, 1, tzinfo=timezone.utc)):
        ids = [person.user.id for person in people]
        WorkspaceMember.objects.filter(member__in=ids).update(created_at=on)

    return back


@pytest.fixture
def ana(person, web, joined):
    ana = person(name="Ana", projects=[web])
    joined(ana)
    return ana


@pytest.fixture
def ben(person, joined):
    ben = person(name="Ben")
    joined(ben)
    return ben


@pytest.fixture
def work(ws, web):
    def add(who, hours, day=dec(10), project=web, **fields):
        minutes = round(hours * HOUR)
        values = {"minutes": minutes, "billable_minutes": minutes, **fields}
        return TimeEntry.objects.create(workspace=ws, user=who.user, project=project, date=day, **values)

    return add


def ask(reader, key, query=MONTH):
    return reader.ok("get", f"{QUESTIONS}{key}/?{query}")


def cells(answer, *names):
    return [tuple(row["cells"].get(name) for name in names) for row in answer["rows"]]


def test_the_list(ws, admin, person):
    rows = admin.ok("get", QUESTIONS)
    keys = [row["key"] for row in rows]
    order = ["longer", "client_hours", "client_work", "workload", "billed", "missing", "own_time"]
    assert [key for key in keys if key in order] == order
    assert next(row for row in rows if row["key"] == "client_hours") == {
        "key": "client_hours",
        "group": "clients",
        "needs_client": True,
        "has_period": True,
    }
    turn_off(ws, "time")
    left = [row["key"] for row in person().ok("get", QUESTIONS)]
    assert left == ["budgets", "longer", "client_work", "workload"]


class TestLongerThanPlanned:
    @pytest.fixture
    def budget(self, admin, web, bakery):
        lines = [
            {"name": "Design", "quantity": "60", "price": "100"},
            {"name": "Support", "price": "100"},
        ]
        return admin.make_budget(lines, project_id=str(web.id), starts_on="2026-10-01")

    @pytest.fixture
    def late(self, budget, ana, work):
        for hours, name in ((72, "Design"), (30, "Support")):
            for part in range(0, hours, 6):
                work(ana, 6, service=Service.objects.get(name=name))

    def test_over(self, admin, ana, web, budget, late):
        answer = ask(ana, "longer", "")
        assert answer["sentence"] == {
            "key": "longer.some",
            "params": {"count": 1, "name": web.name, "hours": 12 * HOUR},
        }
        assert cells(answer, "project", "planned", "worked", "over") == [
            (web.name, 60 * HOUR, 72 * HOUR, 12 * HOUR),
        ]
        assert (answer["is_now"], answer["period"], answer["builder"]) == (True, None, None)
        assert answer["rows"][0]["url"] == f"/northside/budgets/{budget['id']}/"

    def test_what_is_compared(self, admin, ana, web, budget, late):
        assert ask(admin, "longer", "")["sentence"]["key"] == "longer.some"
        # Finished, and it ended 91 days ago
        Budget.objects.update(state="finished", ends_on=dec(31) - timedelta(days=91))
        assert ask(admin, "longer", "")["sentence"]["key"] == "longer.no_plans"
        Budget.objects.update(ends_on=dec(31) - timedelta(days=90))
        [row] = ask(admin, "longer", "")["rows"]
        assert row["cells"]["finished"] == "2026-10-02"
        # Without an end date it's the last day with time
        Budget.objects.update(ends_on=None)
        assert ask(admin, "longer", "")["rows"][0]["cells"]["finished"] == "2026-12-10"
        Budget.objects.update(state="proposed")
        assert ask(admin, "longer", "")["rows"] == []

    def test_the_day_it_was_finished_comes_first(self, admin, late):
        """It was planned until the end of the year, and was done on the first day."""
        Budget.objects.update(state="finished", finished_on=date(2026, 10, 1), ends_on=dec(31))
        assert ask(admin, "longer", "")["sentence"]["key"] == "longer.no_plans"
        Budget.objects.update(finished_on=dec(10))
        assert ask(admin, "longer", "")["rows"][0]["cells"]["finished"] == "2026-12-10"

    def test_a_retainer_never(self, admin, web, bakery, ana, work):
        admin.make_retainer(project_id=str(web.id), starts_on="2026-12-01")
        work(ana, 20, service=Service.objects.get())
        work(ana, 24, service=Service.objects.get())
        assert ask(admin, "longer", "")["sentence"] == {"key": "longer.no_plans", "params": {}}

    def test_nothing_took_longer(self, admin, budget, ana, work):
        work(ana, 10, service=Service.objects.get(name="Design"))
        answer = ask(admin, "longer", "")
        assert answer["sentence"]["key"] == "longer.none"
        assert cells(answer, "worked", "over") == [(10 * HOUR, None)]


class TestHoursOfAClient:
    @pytest.fixture
    def hours(self, admin, web, bakery, ana, ben, make_client, make_item, work):
        lumen = make_client("Lumen", web)
        lines = [{"name": "Building", "billing": "fixed", "price": "6000"}, {"name": "Free", "billing": "not_billed"}]
        admin.make_budget(lines, client_id=str(bakery.id), project_id=str(web.id))
        building = Service.objects.get(name="Building")
        logo, texts = make_item(web, lumen), make_item(web, bakery)
        work(ana, 12, service=building, issue=texts, work_item="WEB-2 Homepage")
        work(ben, 8, service=building)
        work(ana, 2, service=Service.objects.get(name="Free"))
        work(ana, 4, issue=texts, work_item="WEB-2 Homepage")
        work(ana, 5, issue=logo, work_item="WEB-1 Homepage")
        # Before the period
        work(ana, 5, dec(1) - timedelta(days=1), service=building)

    def test_by_line_or_work_item(self, admin, web, bakery, hours):
        answer = ask(admin, "client_hours", f"{MONTH}&client={bakery.id}")
        params = {"client": "Bakery", "hours": 26 * HOUR, "name": "Building", "most": 20 * HOUR}
        assert answer["sentence"] == {"key": "client_hours.some", "params": params}
        assert cells(answer, "project", "work", "minutes", "billable_minutes", "people") == [
            (web.name, "Building", 20 * HOUR, 20 * HOUR, 2),
            (web.name, "WEB-2 Homepage", 4 * HOUR, 4 * HOUR, 1),
            (web.name, "Free", 2 * HOUR, 0, 1),
        ]
        assert answer["totals"] == [{"minutes": 26 * HOUR, "billable_minutes": 24 * HOUR, "people": 2}]
        assert answer["actions"][0]["key"] == "make_client_report"
        assert answer["scope"] == {"seen": 1, "all": 1}

    def test_the_report_builder_has_the_same_total(self, admin, bakery, hours):
        answer = ask(admin, "client_hours", f"{MONTH}&client={bakery.id}")
        report = admin.ok("post", "reports/run/", {"definition": answer["builder"], "today": "2026-12-31"})
        assert report["totals"]["minutes"] == 26 * HOUR
        assert report["totals"]["billable_minutes"] == 24 * HOUR

    def test_most_of_it_without_a_work_item(self, admin, web, bakery, ana, work):
        """The sentence needs a name, so then it's the project."""
        work(ana, 6)
        answer = ask(admin, "client_hours", f"{MONTH}&client={bakery.id}")
        assert answer["sentence"]["params"]["name"] == web.name
        assert cells(answer, "project", "work", "minutes") == [(web.name, "", 6 * HOUR)]

    def test_nothing(self, admin, bakery):
        answer = ask(admin, "client_hours", f"{MONTH}&client={bakery.id}")
        assert answer["sentence"] == {"key": "client_hours.none", "params": {"client": "Bakery"}}

    def test_who_is_it_about(self, admin, ana, bakery, make_client, make_project, other_ws):
        """Without a client it asks which one. Everyone picks from the clients they work for."""
        lumen = make_client("Lumen", make_project("LUM"))
        for key in ("client_hours", "client_work"):
            answer = ask(admin, key)
            assert answer == {
                "key": key,
                "needs_client": True,
                "clients": [{"id": str(row.id), "name": row.name} for row in (bakery, lumen)],
            }
            assert [row["name"] for row in ask(ana, key)["clients"]] == ["Bakery"]
            theirs = ClientCompany.objects.get_or_create(workspace=other_ws, name="Elsewhere")[0]
            for client_id in (theirs.id, uuid4()):
                assert admin.call("get", f"{QUESTIONS}{key}/?{MONTH}&client={client_id}").status_code == 404
            assert ana.call("get", f"{QUESTIONS}{key}/?{MONTH}&client={lumen.id}").status_code == 404
            assert admin.call("get", f"{QUESTIONS}{key}/?{MONTH}&client=no").status_code == 400


class TestWhatWeDid:
    @pytest.fixture
    def done(self, ws, web):
        state = State.objects.create(workspace=ws, project=web, name="Done", group="completed", color="#000000")

        def finish(item, moment):
            # Saving would set the time itself
            type(item).objects.filter(pk=item.pk).update(state=state, completed_at=moment, name=moment[:16])

        return finish

    def test_finished_in_the_timezone_of_the_reader(self, admin, web, bakery, make_item, done, ana, work):
        admin.user.user_timezone = "America/New_York"
        admin.user.save()
        in_time, too_late = make_item(web), make_item(web)
        # 23:30 on December 31, and 00:30 on January 1
        done(in_time, "2027-01-01T04:30:00+00:00")
        done(too_late, "2027-01-01T05:30:00+00:00")
        work(ana, 3, issue=in_time)
        work(ana, 2, dec(1) - timedelta(days=9), issue=in_time)
        answer = ask(admin, "client_work", f"{MONTH}&client={bakery.id}")
        # The hours of these days, also when the work began before
        params = {"count": 1, "client": "Bakery", "hours": 3 * HOUR}
        assert answer["sentence"] == {"key": "client_work.some", "params": params}
        [row] = answer["rows"]
        assert row["cells"]["date"] == "2026-12-31"
        assert (row["cells"]["project"], row["cells"]["minutes"]) == (web.name, 3 * HOUR)
        assert row["url"].startswith("/northside/browse/WEB-")
        asked = f"{QUESTIONS}client_work/records/?column=minutes&{MONTH}&client={bakery.id}"
        for only in ("", f"&row={row['key']}"):
            behind = admin.ok("get", f"{asked}{only}")
            assert (behind["value"], len(behind["results"])) == (3 * HOUR, 1)

    def test_reviews_and_milestones(self, ws, admin, web, bakery, make_item):
        item = make_item(web, bakery)
        ClientWorkItem.objects.update(is_shared=True)
        ReviewRound.objects.create(
            client_item=ClientWorkItem.objects.get(issue=item), workspace=ws, project=web, version=1
        )
        Milestone.objects.create(workspace=ws, project=web, company=bakery, name="Launch", date=dec(20), state="done")
        for name, day, state in (("Later", date(2027, 1, 20), "done"), ("Open", dec(20), "planned")):
            Milestone.objects.create(workspace=ws, project=web, company=bakery, name=name, date=day, state=state)
        answer = ask(admin, "client_work", f"{MONTH}&client={bakery.id}")
        assert answer["sentence"] == {"key": "client_work.none", "params": {"client": "Bakery"}}
        assert [row["name"] for row in answer["reviews"]] == [item.name]
        assert [(row["name"], row["date"]) for row in answer["milestones"]] == [("Launch", "2026-12-20")]

    def test_an_admin_who_is_not_on_a_project(self, admin, web, bakery, make_item, done, ana, work):
        """Its hours count, as on the Time page. Its work items don't, as in reports about work."""
        item = make_item(web)
        done(item, "2026-12-10T10:00:00+00:00")
        work(ana, 3, issue=item)
        web.project_projectmember.filter(member=admin.user).delete()
        asked = f"{MONTH}&client={bakery.id}"
        assert ask(admin, "client_hours", asked)["sentence"]["params"]["hours"] == 3 * HOUR
        work_done = ask(admin, "client_work", asked)
        assert (work_done["rows"], work_done["scope"]) == ([], {"seen": 0, "all": 1})


class TestWorkload:
    WEEK = "period=custom&start=2027-01-04&end=2027-01-08"

    @pytest.fixture
    def plan(self, ws, web, admin, ana, ben, person, joined):
        """Ana works three days, and has 30 hours in them. Ben has 10, Omar 30 of 40."""
        omar = person(name="Omar")
        joined(admin, omar)
        WorkingHours.objects.create(
            workspace=ws, user=ana.user, minutes=[480] * 3 + [0] * 4, starts_on=date(2020, 1, 1)
        )

        def book(who, hours, last=8, **fields):
            days = {"first_day": date(2027, 1, 4), "last_day": date(2027, 1, last)}
            values = {"divide": "total", "minutes": hours * HOUR, **days, **fields}
            Booking.objects.create(workspace=ws, project=web, user=who.user, **values)

        book(ana, 30, 6)
        book(ben, 10)
        book(ben, 4, is_firm=False)
        book(omar, 30)
        book(admin, 40)
        return omar

    def test_too_much_and_too_little(self, admin, ben, plan):
        answer = ask(ben, "workload", self.WEEK)
        assert answer["sentence"] == {
            "key": "workload.both",
            "params": {
                **{"over_count": 1, "over": "Ana Diaz", "over_hours": 6 * HOUR},
                **{"free_count": 1, "free": "Ben Diaz", "free_hours": 30 * HOUR},
            },
        }
        assert cells(answer, "person", "room", "booked", "maybe", "free") == [
            ("Ana Diaz", 24 * HOUR, 30 * HOUR, 0, -6 * HOUR),
            ("Ben Diaz", 40 * HOUR, 10 * HOUR, 4 * HOUR, 30 * HOUR),
            ("Omar Diaz", 40 * HOUR, 30 * HOUR, 0, 10 * HOUR),
            ("Tess Hill", 40 * HOUR, 40 * HOUR, 0, 0),
        ]
        assert [row.get("flag") for row in answer["rows"]] == ["over", "free", None, None]
        assert answer["actions"] == [{"key": "open_plan", "url": "/northside/planning/"}]

    def test_everyone_with_free_time(self, ben, plan, person, joined):
        """They're all counted, and the chart has the ones who aren't booked at all."""
        joined(person(name="Zoe"), person(name="Noor"))
        answer = ask(ben, "workload", self.WEEK)
        assert answer["sentence"]["params"] == {
            **{"over_count": 1, "over": "Ana Diaz", "over_hours": 6 * HOUR},
            **{"free_count": 3, "free": "Noor Diaz", "free_hours": 40 * HOUR},
        }
        booked, room = answer["chart"]["series"]
        assert [(point["name"], point["value"]) for point in booked["points"]] == [
            *(("Ana Diaz", 30 * HOUR), ("Noor Diaz", 0), ("Zoe Diaz", 0), ("Ben Diaz", 10 * HOUR)),
            *(("Omar Diaz", 30 * HOUR), ("Tess Hill", 40 * HOUR)),
        ]
        assert [point["value"] for point in room["points"]] == [24 * HOUR, *[40 * HOUR] * 5]

    def test_nobody_is_booked(self, ben):
        answer = ask(ben, "workload", self.WEEK)
        assert (answer["sentence"]["key"], answer["chart"]) == ("workload.free", None)

    def test_hidden_maybe_bookings(self, ws, admin, ben, plan):
        PlanSettings.objects.create(workspace=ws, shows_maybe=False)
        assert "maybe" not in {column["key"] for column in ask(ben, "workload", self.WEEK)["columns"]}
        assert cells(ask(ben, "workload", self.WEEK), "maybe")[1] == (None,)
        assert cells(ask(admin, "workload", self.WEEK), "maybe")[1] == (4 * HOUR,)

    def test_it_starts_with_this_week(self, admin, plan):
        assert ask(admin, "workload", "")["period"] == {"start": "2026-12-28", "end": "2027-01-03"}


class TestBilled:
    @pytest.fixture
    def table_c(self, ws, ana, ben, work, bakery):
        """Four weeks. Ana works 40 hours in each, Ben 20."""
        WorkingHours.objects.create(workspace=ws, user=ben.user, minutes=[240] * 5 + [0, 0], starts_on=date(2020, 1, 1))
        for _ in range(12):
            work(ana, 10, dec(4))
        work(ana, 6, dec(4), billable_minutes=0, is_billable=False)
        for _ in range(4):
            work(ben, 10, dec(4))

    ASKED = "period=custom&start=2026-11-09&end=2026-12-04"

    def test_table_c(self, admin, ana, ben, joined, table_c):
        joined(admin, on=datetime(2026, 12, 28, tzinfo=timezone.utc))
        answer = ask(admin, "billed", self.ASKED)
        rows = cells(answer, "person", "room", "minutes", "billable_minutes", "share")
        assert ("Ana Diaz", 160 * HOUR, 126 * HOUR, 120 * HOUR, "75.0") in rows
        assert ("Ben Diaz", 80 * HOUR, 40 * HOUR, 40 * HOUR, "50.0") in rows
        assert answer["sentence"] == {
            "key": "billed.team",
            "params": {"billed": 160 * HOUR, "room": 240 * HOUR, "percent": 67},
        }

    def test_a_member_sees_their_own(self, ana, ben, table_c):
        answer = ask(ana, "billed", self.ASKED)
        assert cells(answer, "person", "share") == [("Ana Diaz", "75.0")]
        assert answer["sentence"]["key"] == "billed.own"
        assert "Ben" not in str(answer)

    def test_no_room(self, ws, ana):
        WorkingHours.objects.all().delete()
        answer = ask(ana, "billed")
        assert answer["sentence"] == {"key": "billed.no_room", "params": {}}
        assert answer["actions"] == [{"key": "set_hours", "url": "/northside/settings/working-hours/"}]

    def test_no_working_days_yet(self, admin, ana):
        """On a weekend that starts the period, the hours are set and nobody had to work."""
        weekend = "period=custom&start=2026-12-26&end=2026-12-27"
        for who in (admin, ana):
            assert ask(who, "billed", weekend)["sentence"] == {"key": "billed.no_days", "params": {}}
        assert "set_hours" not in str(ask(admin, "billed", weekend)["actions"])

    def test_only_up_to_today(self, ana, work):
        # Thursday, December 31. December 28 to 31 are four days
        answer = ask(ana, "billed", "period=this_week")
        assert cells(answer, "room") == [(32 * HOUR,)]


class TestMissingHours:
    LAST = "period=custom&start=2026-12-14&end=2026-12-20"

    @pytest.fixture
    def week(self, ana, ben, work):
        """40 hours each. Enough starts at 32."""
        for day in range(14, 18):
            work(ana, 8, dec(day))
            work(ben, 8 if day < 17 else 7 + 59 / 60, dec(day))

    def test_less_than_most_of_it(self, admin, ben, joined, week):
        joined(admin, on=datetime(2026, 12, 28, tzinfo=timezone.utc))
        answer = ask(admin, "missing", self.LAST)
        # The owner joined later, so there's nothing to miss
        assert cells(answer, "person", "room", "minutes", "missing") == [
            ("Ben Diaz", 40 * HOUR, 32 * HOUR - 1, 8 * HOUR + 1)
        ]
        params = {"count": 1, "first": "2026-12-14", "last": "2026-12-20", "hours": 8 * HOUR + 1}
        assert answer["sentence"] == {"key": "missing.some", "params": params}
        assert answer["actions"] == [{"key": "see_time", "url": "/northside/time/?tab=everyone"}]
        assert answer["rows"][0]["url"] == f"/northside/time/?week=2026-12-14&person={ben.user.id}"
        [own] = ask(ben, "missing", self.LAST)["rows"]
        assert own["url"] == "/northside/time/?week=2026-12-14"
        assert ask(ben, "missing", self.LAST)["actions"] == [
            {"key": "see_own_time", "url": "/northside/time/?week=2026-12-14"}
        ]

    def test_everything_is_in(self, admin, ana, joined, week):
        joined(admin, on=datetime(2026, 12, 28, tzinfo=timezone.utc))
        answer = ask(ana, "missing", self.LAST)
        assert (answer["sentence"], answer["actions"]) == ({"key": "missing.none", "params": {}}, [])

    def test_without_working_hours(self, admin, week):
        WorkingHours.objects.all().delete()
        answer = ask(admin, "missing", self.LAST)
        assert answer["sentence"] == {"key": "missing.no_room", "params": {}}
        assert answer["actions"] == [{"key": "set_hours", "url": "/northside/settings/working-hours/"}]

    def test_without_working_days(self, admin, joined):
        """Nobody was on the team yet, so nobody's hours are in either."""
        joined(admin, on=datetime(2026, 12, 28, tzinfo=timezone.utc))
        assert ask(admin, "missing", self.LAST)["sentence"] == {"key": "missing.no_days", "params": {}}

    def test_it_is_about_last_week(self, admin):
        assert ask(admin, "missing", "")["period"] == {"start": "2026-12-21", "end": "2026-12-27"}

    def test_a_manager_sees_their_people(self, ana, ben, person, week, work):
        omar = person(name="Omar")
        assert ask(omar, "missing", self.LAST)["rows"] == []
        WorkspaceMember.objects.filter(member=ben.user).update(manager=omar.user)
        assert cells(ask(omar, "missing", self.LAST), "person") == [("Ben Diaz",)]
        assert cells(ask(ben, "missing", self.LAST), "person") == [("Ben Diaz",)]
        assert ask(ana, "missing", self.LAST)["rows"] == []

    def test_time_off_says_no_reason(self, ws, admin, ben, joined, work):
        joined(admin, on=datetime(2026, 12, 28, tzinfo=timezone.utc))
        turn_on(ws, "time_off")
        kind = TimeOffKind.objects.create(workspace=ws, name="Surgery", color="#000000", icon="heart", preset="sick")
        days = {"first_day": dec(18), "last_day": dec(18), "note": "In hospital"}
        TimeOff.objects.create(workspace=ws, person=ben.user, kind=kind, state="approved", **days)
        work(ben, 8, dec(14))
        answer = admin.call("get", f"{QUESTIONS}missing/?{self.LAST}")
        assert cells(answer.data, "person", "room") == [("Ben Diaz", 32 * HOUR)]
        assert not any(word in answer.content.decode() for word in ("Surgery", "hospital", "sick"))


class TestOwnWork:
    def test_the_share(self, admin, ana, web, bakery, make_project, work):
        inside = make_project("OWN")
        for _ in range(12):
            work(ana, 10)
        work(ana, 15, project=inside, work_item="Sales")
        work(ana, 5, project=inside, work_item="Meetings")
        answer = ask(admin, "own_time")
        params = {"hours": 20 * HOUR, "percent": 14, "name": inside.name}
        assert answer["sentence"] == {"key": "own_time.some", "params": params}
        assert cells(answer, "project", "work", "minutes", "share") == [
            (inside.name, "Sales", 15 * HOUR, "10.7"),
            (inside.name, "Meetings", 5 * HOUR, "3.6"),
        ]
        report = admin.ok("post", "reports/run/", {"definition": answer["builder"], "today": "2026-12-31"})
        assert report["totals"]["minutes"] == 20 * HOUR

    def test_all_for_clients(self, admin, ana, bakery, work):
        work(ana, 1)
        assert ask(admin, "own_time")["sentence"] == {"key": "own_time.none", "params": {}}

    def test_no_hours_at_all(self, admin):
        assert ask(admin, "own_time")["sentence"] == {"key": "own_time.no_time", "params": {}}


class TestWhoSeesWhat:
    def test_member_sees_their_projects_only(self, ana, web, bakery, make_project, make_client, work):
        others = [make_project(f"P{number}") for number in range(8)]
        shop = make_client("Shop", *others)
        for project in others:
            work(ana, 1, project=project)
        work(ana, 2)
        answer = ask(ana, "client_hours", f"{MONTH}&client={bakery.id}")
        assert answer["scope"] == {"seen": 1, "all": 9}
        assert answer["sentence"]["params"]["hours"] == 2 * HOUR
        assert ana.call("get", f"{QUESTIONS}client_hours/?{MONTH}&client={shop.id}").status_code == 404
        assert ask(ana, "own_time")["scope"] == {"seen": 1, "all": 9}

    def test_budgets_with_amounts(self, ws, admin, person, bakery):
        own, every, none = person(money="own"), person(money="all"), person()
        fields = {"client": bakery, "workspace": ws, "currency": "USD"}
        theirs = Budget.objects.create(**fields, number=1, name="Website", owner=own.user)
        other = Budget.objects.create(**fields, number=2, name="Shop", owner=ws.owner)
        Budget.objects.create(**fields, number=3, name="Offer", owner=own.user, state="proposed")

        def seen(who):
            return set(Reader(who.user, ws, dec(31), 1).money_budgets())

        assert (seen(admin), seen(own), seen(every), seen(none)) == ({theirs, other}, {theirs}, {theirs, other}, set())

    def test_guests_and_strangers(self, person, stranger, bakery):
        guest = person(role=5, money="all")
        for path in (QUESTIONS, f"{QUESTIONS}billed/?{MONTH}"):
            assert guest.call("get", path).status_code == 403
            stranger_here = stranger.get(f"/api/workspaces/northside/{path}")
            assert stranger_here.status_code == 403
        assert stranger.call("get", f"{QUESTIONS}client_hours/?{MONTH}&client={bakery.id}").status_code == 404

    def test_a_question_that_is_not_there(self, admin):
        assert admin.call("get", f"{QUESTIONS}nothing/?{MONTH}").status_code == 404

    def test_modules_off(self, ws, admin):
        turn_off(ws, "planning")
        assert admin.call("get", f"{QUESTIONS}workload/").status_code == 404
        turn_off(ws, "reports")
        for path in (QUESTIONS, f"{QUESTIONS}billed/?{MONTH}"):
            assert admin.call("get", path).status_code == 404

    def test_a_bad_period(self, admin):
        for query, error in {
            "period=custom": "Pick a first and a last day.",
            "period=soon": "Pick a period.",
            "period=custom&start=2023-01-01&end=2026-12-31": "Pick three years at most.",
        }.items():
            response = admin.call("get", f"{QUESTIONS}billed/?{query}")
            assert (response.status_code, response.data) == (400, {"error": error, "field": "period"})
