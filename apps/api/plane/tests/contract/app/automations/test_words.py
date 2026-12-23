# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""What messages fill in, who "whoever is assigned" is, and which day "five working days" lands on."""

import json
from datetime import date, datetime
from pathlib import Path
from zoneinfo import ZoneInfo

import pytest
from django.utils import timezone

from plane.db.models import (
    IssueComment,
    Profile,
    Project,
    ProjectMember,
    ProjectUpdate,
    TimeEntry,
    WorkspaceMember,
)
from plane.utils.automations import parts, people
from plane.utils.automations.dates import add_working_days, day_after, last_slot
from plane.utils.automations.languages import CHOICES, short_date
from plane.utils.automations.parts.base import Ctx, Word
from plane.utils.automations.words import fill

from .helpers import add_item, add_person, add_request, add_review, share

pytestmark = [pytest.mark.contract, pytest.mark.django_db]

NOW = datetime(2026, 12, 24, 10, 0, tzinfo=ZoneInfo("UTC"))  # A Thursday
BERLIN = ZoneInfo("Europe/Berlin")


@pytest.fixture
def ctx(ws, tess):
    return Ctx(workspace=ws, owner=tess, now=NOW)


@pytest.fixture
def say(ctx):
    def make(text, record, about="work_item", **data):
        kind = parts.abouts("northside")[about]
        return fill(text, kind, kind.base("northside").get(pk=record.pk), ctx, **data)

    return make


class TestLanguage:
    def test_a_message_is_in_the_language_of_its_writer(self, say, web, tess, ctx):
        Profile.objects.update_or_create(user=tess, defaults={"language": "de"})
        item = add_item(web, priority="high", target_date=date(2026, 12, 22))
        assert say("{priority} bis {due_date}, {today+5}", item)[0] == "Hoch bis 22. Dezember 2026, 29. Dezember 2026"

    def test_every_language_has_its_own_dates(self):
        for language in CHOICES:
            assert short_date(date(2026, 12, 22), language) != "22 Dec 2026", language
        assert short_date(None, "de") == ""

    def test_the_words_are_those_on_screen(self):
        folder = Path(__file__).parents[7] / "packages/i18n/src/locales"
        if not folder.exists():
            pytest.skip("The texts of the app aren't here")
        assert {path.name for path in folder.iterdir()} == {*CHOICES, "en"}
        for language, words in CHOICES.items():
            texts = json.loads((folder / language / "automation-rules.json").read_text())
            assert words == {key: texts["automation_rules"]["choice"][key] for key in words}, language


class TestWords:
    def test_a_message(self, say, web, omar, lena, acme):
        Project.objects.filter(pk=web.pk).update(project_lead=lena)
        item = add_item(web, "Homepage", people=[omar], priority="high", target_date=date(2026, 12, 22))
        text = "{name} ({key}) for {client} in {project}: {state}, {priority}, due {due_date}. {people}, {lead}."
        assert say(text, item) == (
            f"Homepage (WEB-{item.sequence_id}) for Acme in Project WEB: Todo, High, due 22 Dec 2026. "
            "Omar Reed, Lena Voss.",
            [],
        )

    def test_values_are_never_read_again(self, say, web, acme):
        item = add_item(web, "{client} <b>x</b>\nBcc: a@b.c")
        assert say("{name}", item) == ("{client} <b>x</b>\nBcc: a@b.c", [])

    def test_a_client_never_reads_team_words(self, say, web, omar, acme, tess):
        item = add_item(web, people=[omar])
        IssueComment.objects.create(issue=item, project=web, actor=omar, comment_html="<p>They pay late</p>")
        text, left_out = say("{name}: {state} {people} {comment} {lead}{author}", item, client=True)
        assert text == "Homepage:    " and left_out == ["state", "people", "comment", "lead", "author"]

    def test_unknown_words_stay(self, say, item):
        assert say("{nope} {name} {} { name }", item) == ("{nope} Homepage {} { name }", [])

    def test_days_from_today(self, say, item):
        assert say("{today}, {today+5}, {today+5w}, {today-1}", item)[0] == (
            "24 Dec 2026, 29 Dec 2026, 31 Dec 2026, 23 Dec 2026"
        )

    def test_links_lead_to_the_right_side(self, say, web, acme, settings):
        settings.WEB_URL = "https://app.example.com"
        item = add_item(web)
        given = share(item, acme)
        assert say("{link}", item)[0] == f"https://app.example.com/northside/browse/WEB-{item.sequence_id}/"
        assert say("{link}", item, client=True)[0] == f"https://app.example.com/portal/northside/requests/{given.id}/"

    def test_a_link_for_clients_never_leads_to_hidden_work(self, say, web, acme, settings):
        settings.WEB_URL = "https://app.example.com"
        item = add_item(web)
        share(item, acme, is_shared=False)
        assert say("{link}", item, client=True)[0] == "https://app.example.com/portal/northside/"

    def test_words_of_other_records(self, say, web, omar, acme, tess):
        ProjectUpdate.objects.create(project=web, author=tess, health="at_risk", text="x")
        assert say("{name} {health} {client}", web, "project")[0] == "Project WEB At risk Acme"
        entry = TimeEntry.objects.create(project=web, user=omar, work_item="WEB-9 Gone", date=NOW.date(), minutes=90)
        assert say("{person}: {minutes} on {date} for {name}", entry, "time_entry")[0] == (
            "Omar Reed: 90 on 24 Dec 2026 for WEB-9 Gone"
        )
        review = add_review(share(add_item(web), acme), version=2)
        assert say("{name} v{version}", review, "review", client=True)[0] == "Homepage v2"
        assert say("{name} {client}", acme.contacts.get(), "client_contact", client=True)[0] == "Cleo Park Acme"

    def test_the_comment_that_started_it(self, say, web, omar, ctx, item):
        first = IssueComment.objects.create(issue=item, project=web, actor=omar, comment_html="<p>First</p>")
        IssueComment.objects.create(issue=item, project=web, actor=ctx.owner, comment_html="<p>Second</p>")
        assert say("{author}: {comment}", item)[0] == "Tess Hill: Second"
        ctx.changes = [{"field": "comment", "old": None, "new": str(first.id)}]
        assert say("{author}: {comment}", item)[0] == "Omar Reed: First"

    def test_words_a_step_brings_along(self, say, item):
        assert say("{new_item} for {contact}", item, extra={"new_item": "WEB-2 Welcome"}) == (
            "WEB-2 Welcome for ",
            ["contact"],
        )
        assert say("Hi {contact}, {new_item}", item, client=True, extra={"new_item": "x", "contact": "Cleo"}) == (
            "Hi Cleo, ",
            ["new_item"],
        )

    def test_amounts_are_left_out(self, say, item, monkeypatch, tess):
        about = parts.abouts("northside")["work_item"]
        margin = Word("margin", lambda record, ctx: "12 percent", is_money=True)
        monkeypatch.setattr(type(about), "words", [*about.words, margin])
        assert say("Margin {margin}", item, reader=tess) == ("Margin ", ["margin"])
        monkeypatch.setattr("plane.utils.automations.words.sees_money", lambda user, slug: user == tess)
        assert say("Margin {margin}", item, reader=tess) == ("Margin 12 percent", [])
        # Without a reader nobody checked, so nobody sees it
        assert say("Margin {margin}", item) == ("Margin ", ["margin"])


class TestPeople:
    @pytest.fixture
    def find(self, ctx):
        def ask(record, *who, about="work_item"):
            kind = parts.abouts("northside")[about] if about else None
            record = kind.base("northside").get(pk=record.pk) if kind else None
            who = [{"role": item} if isinstance(item, str) else {"user": str(item.id)} for item in who]
            return [user.first_name for user in people.find(who, kind, record, ctx)]

        return ask

    def test_relative_people_of_work(self, find, web, tess, omar, lena, acme):
        Project.objects.filter(pk=web.pk).update(project_lead=lena)
        item = add_item(web, people=[omar], created_by=None)
        type(item).objects.filter(pk=item.pk).update(created_by=lena)
        assert find(item, "assigned") == ["Omar"]
        assert find(item, "made_by") == ["Lena"] == find(item, "lead")
        assert set(find(item, "project_admins")) == {"Tess", "Lena"}
        assert find(item, "workspace_admins") == ["Tess"]
        # Nobody twice
        assert find(item, "assigned", omar, "lead", "made_by") == ["Omar", "Lena"]

    def test_relative_people_of_other_records(self, find, web, tess, omar, lena, acme):
        Project.objects.filter(pk=web.pk).update(project_lead=lena)
        item = add_item(web, people=[omar])
        assert find(add_review(share(item, acme), sent_by=omar), "sent_by", "assigned", about="review") == ["Omar"]
        assert find(add_request(web, acme), "assigned", "lead", about="request") == ["Lena"]
        for author in (omar, tess):
            ProjectUpdate.objects.create(project=web, author=author, health="on_track", text="x")
        assert find(web, "author", about="project") == ["Tess"]
        assert (
            find(acme, "lead", about="client") == ["Lena"] == find(acme.contacts.get(), "lead", about="client_contact")
        )
        entry = TimeEntry.objects.create(project=web, user=omar, work_item="x", date=NOW.date(), minutes=5)
        assert find(entry, "person", about="time_entry") == ["Omar"]
        assert find(None, "workspace_admins", about=None) == ["Tess"]

    def test_guests_bots_and_people_who_left_hear_nothing(self, find, ws, web, tess, omar, gina, other):
        bot = add_person(ws, "Robo Bot", web=(web, 15))
        type(bot).objects.filter(pk=bot.pk).update(is_bot=True)
        item = add_item(web, people=[omar, gina, tess, bot])
        assert set(find(item, "assigned")) == {"Omar", "Tess"}
        WorkspaceMember.objects.filter(member=omar).update(is_active=False)
        assert find(item, "assigned", omar, gina, other.owner) == ["Tess"]

    def test_fifty_people_at_most(self, find, ws, web):
        crowd = [add_person(ws, f"Person {number}") for number in range(52)]
        assert len(find(add_item(web), *crowd)) == 50

    def test_a_project_admin_who_left_the_project(self, find, web, lena, item):
        ProjectMember.objects.filter(member=lena).update(is_active=False)
        assert find(item, "project_admins") == ["Tess"]


class TestDays:
    def test_five_working_days_skip_the_weekend(self, ctx):
        assert day_after({"days": 5, "unit": "working", "from": "today"}, None, ctx) == date(2026, 12, 31)
        assert day_after({"days": 5, "unit": "calendar", "from": "today"}, None, ctx) == date(2026, 12, 29)

    def test_from_the_due_date(self, ctx):
        due = date(2027, 1, 4)  # A Monday
        assert day_after({"days": -1, "unit": "working", "from": "due_date"}, due, ctx) == date(2027, 1, 1)
        assert day_after({"days": 0, "unit": "working", "from": "due_date"}, due, ctx) == due
        assert day_after({"days": 7, "unit": "calendar", "from": "due_date"}, None, ctx) is None

    def test_someone_without_working_days(self, ctx, monkeypatch):
        monkeypatch.setattr("plane.utils.automations.dates.WorkCalendar.working", lambda self, user_id, day: 0)
        # Nothing to go by, so Monday to Friday counts
        assert day_after({"days": 5, "unit": "working", "from": "today"}, None, ctx) == date(2026, 12, 31)

    def test_today_is_the_workspaces(self, ws, tess):
        ws.timezone = "Pacific/Auckland"
        late = Ctx(workspace=ws, owner=tess, now=datetime(2026, 12, 24, 12, tzinfo=ZoneInfo("UTC")))
        assert late.today == date(2026, 12, 25)


class TestSlots:
    def slot(self, when, tz=BERLIN, **clock):
        return last_slot({"time": "09:00", **clock}, when.replace(tzinfo=tz), tz)

    def test_every_day(self):
        assert self.slot(datetime(2026, 12, 24, 9, 0), every="day").date() == date(2026, 12, 24)
        assert self.slot(datetime(2026, 12, 24, 8, 59), every="day").date() == date(2026, 12, 23)

    def test_every_monday(self):
        assert self.slot(datetime(2026, 12, 24, 9, 0), every="week", weekday=0).date() == date(2026, 12, 21)
        assert self.slot(datetime(2026, 12, 21, 8, 0), every="week", weekday=0).date() == date(2026, 12, 14)
        assert self.slot(datetime(2026, 12, 21, 9, 5), every="week", weekday=0).date() == date(2026, 12, 21)

    def test_the_31st_in_february(self):
        assert self.slot(datetime(2027, 3, 1, 12), every="month", day=31).date() == date(2027, 2, 28)
        assert self.slot(datetime(2027, 1, 30, 12), every="month", day=31).date() == date(2026, 12, 31)

    def test_an_hour_that_is_skipped_or_comes_twice(self):
        """The clock goes from 02:00 to 03:00 on 28 March 2027, and back on 31 October."""
        clock = {"every": "day", "time": "02:30"}
        utc = ZoneInfo("UTC")
        for start, day in ((datetime(2027, 3, 27, 23), 28), (datetime(2027, 10, 30, 22), 31)):
            slots = {
                last_slot(clock, start.replace(tzinfo=utc).astimezone(BERLIN) + step, BERLIN).date()
                for step in (datetime(2000, 1, 1, hour) - datetime(2000, 1, 1) for hour in range(1, 23))
            }
            assert max(slots).day == day and len(slots) == 2


class TestWorkingDaysOfTheOwner:
    """With hours and holidays of their own. Only the days that were asked for can be read."""

    @pytest.fixture
    def works(self, monkeypatch, tess, ws):
        def use(works_on):
            class Calendar:
                def __init__(self, workspace, user_ids, first, last):
                    self.first, self.last = first, last

                def working(self, user_id, day):
                    if not self.first <= day <= self.last:
                        raise AssertionError(f"{day} was never loaded")
                    return 480 if works_on(day) else 0

            monkeypatch.setattr("plane.utils.automations.dates.WorkCalendar", Calendar)
            return Ctx(workspace=ws, owner=tess, now=timezone.now())

        return use

    def test_a_week_off_is_skipped(self, works):
        ctx = works(lambda day: day.weekday() < 5 and not date(2026, 12, 24) <= day <= date(2027, 1, 3))
        assert add_working_days(date(2026, 12, 23), 1, ctx) == date(2027, 1, 4)

    def test_counting_back(self, works):
        ctx = works(lambda day: day.weekday() == 0)
        assert add_working_days(date(2026, 12, 23), -2, ctx) == date(2026, 12, 14)

    def test_someone_who_stops_working(self, works):
        """Their own days run out, so Monday to Friday counts. It never looks for a day that doesn't come."""
        ctx = works(lambda day: day <= date(2026, 12, 25))
        assert add_working_days(date(2026, 12, 23), 5, ctx) == date(2026, 12, 30)

    def test_today(self, works):
        assert add_working_days(date(2026, 12, 26), 0, works(lambda day: True)) == date(2026, 12, 26)
