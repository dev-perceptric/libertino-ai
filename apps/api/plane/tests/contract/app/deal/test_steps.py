# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""What has to happen next on a deal: who a step is for, and the email in the morning."""

from datetime import date

import pytest
from django.utils import timezone

from plane.bgtasks.deal_task import remind_of_steps
from plane.bgtasks.notify_task import send_record_emails
from plane.db.models import Deal, DealMember, DealStep, Notification, WorkspaceMember
from plane.tests.contract.app.budget.conftest import Person
from plane.tests.team import while_open
from plane.utils.deal_steps import remind
from plane.utils.deals import stages_of
from plane.utils.modules import turn_off, turn_on

pytestmark = [pytest.mark.contract, pytest.mark.django_db]


def steps_url(deal):
    return f"deals/{deal['id']}/steps/"


def add(person, deal, text="Call", **fields):
    """Add a step, and get its id."""
    page = person.ok("post", steps_url(deal), {"text": text, **fields})
    return next(step["id"] for step in page["steps"] if step["text"] == text)


def mine(person):
    return [step["text"] for step in person.ok("get", "deal-steps/mine/")["results"]]


def join(deal, person):
    DealMember.objects.create(deal_id=deal["id"], user=person.user)


def leave(person, is_active=False):
    WorkspaceMember.objects.filter(member=person.user).update(is_active=is_active)


class TestSteps:
    def test_the_next_step_is_the_earliest_open_one(self, mia, make_deal, clock):
        clock("2026-12-15T12:00:00Z")
        deal = make_deal(mia)
        add(mia, deal, "No day")
        add(mia, deal, "Later", due_on="2026-12-20")
        first = add(mia, deal, "First", due_on="2026-12-10")
        step = mia.ok("get", f"deals/{deal['id']}/")["next_step"]
        assert step == {
            "id": first,
            "text": "First",
            "due_on": date(2026, 12, 10),
            "is_late": True,
            "person_name": "Mia Diaz",
        }
        page = mia.ok("patch", f"deal-steps/{first}/", {"is_done": True})
        assert page["next_step"]["text"] == "Later"
        assert [step["text"] for step in page["steps"]] == ["Later", "No day", "First"]
        assert page["steps"][2]["done_at"] is not None

    def test_without_a_day_the_oldest_one_is_next(self, mia, make_deal):
        deal = make_deal(mia)
        add(mia, deal, "Old"), add(mia, deal, "New")
        assert mia.ok("get", f"deals/{deal['id']}/")["next_step"]["text"] == "Old"

    def test_change_and_delete(self, mia, noor, make_deal):
        deal = make_deal(mia)
        join(deal, noor)
        step = add(mia, deal, person_id=str(noor.user.id))
        page = mia.ok(
            "patch", f"deal-steps/{step}/", {"text": "Write", "due_on": "2027-01-04", "person_id": str(mia.user.id)}
        )
        [row] = page["steps"]
        assert (row["text"], row["due_on"], row["person"]["name"]) == ("Write", date(2027, 1, 4), "Mia Diaz")
        assert mia.ok("delete", f"deal-steps/{step}/")["steps"] == []

    @pytest.mark.parametrize(
        ("data", "error", "field"),
        [
            ({}, "Say what has to happen.", "text"),
            ({"text": " "}, "Say what has to happen.", "text"),
            ({"text": "Call", "due_on": "soon"}, "Pick a date.", "due_on"),
        ],
    )
    def test_what_cant_be_saved(self, mia, make_deal, data, error, field):
        assert mia.refused("post", steps_url(make_deal(mia)), data) == (error, field)

    def test_only_people_who_can_open_the_deal_get_steps(self, admin, mia, noor, no_money, person, other_ws, make_deal):
        deal = make_deal(mia)
        join(deal, no_money)
        for someone in (noor.user, no_money.user, person(money="all").user):
            assert mia.refused("post", steps_url(deal), {"text": "Call", "person_id": str(someone.id)}) == (
                f"{someone.first_name} Diaz can't open this deal. Add them to it first.",
                "person_id",
            )
        outsider = {"text": "Call", "person_id": str(other_ws.owner_id)}
        assert mia.refused("post", steps_url(deal), outsider) == ("Pick someone from the team.", "person_id")
        join(deal, noor)
        add(mia, deal, person_id=str(noor.user.id))
        add(mia, deal, "For an admin", person_id=str(admin.user.id))

    def test_someone_who_was_added_ticks_their_own(self, mia, noor, make_deal):
        deal = make_deal(mia)
        join(deal, noor)
        hers, other = add(mia, deal, "Hers", person_id=str(noor.user.id)), add(mia, deal, "Other")
        page = noor.ok("patch", f"deal-steps/{hers}/", {"is_done": True, "due_on": "2027-01-04"})
        assert {step["text"]: step["can_edit"] for step in page["steps"]} == {"Hers": True, "Other": False}
        for method, step, data in [
            ("patch", other, {"is_done": True}),
            ("patch", hers, {"text": "Mine"}),
            ("patch", hers, {"person_id": str(mia.user.id)}),
            ("delete", hers, None),
        ]:
            assert noor.call(method, f"deal-steps/{step}/", data).status_code == 403
        assert noor.call("post", steps_url(deal), {"text": "Call"}).status_code == 403

    def test_a_step_of_a_deal_they_cant_open(self, admin, mia, noor, other_ws, make_deal):
        step = add(mia, make_deal(mia))
        turn_on(other_ws, "sales")
        olga = Person(other_ws.owner, base="/api/workspaces/southside")
        for reader in (noor, olga):
            assert reader.call("patch", f"deal-steps/{step}/", {"is_done": True}).status_code == 404
            assert reader.call("delete", f"deal-steps/{step}/").status_code == 404

    def test_a_closed_deal_gets_no_new_ones(self, mia, ws, make_deal):
        deal = make_deal(mia)
        Deal.objects.update(stage=stages_of(ws)[-1])
        assert mia.refused("post", steps_url(deal), {"text": "Call"})[0] == "This deal is lost. Reopen it first."

    def test_ticking_is_in_the_history(self, mia, make_deal):
        deal = make_deal(mia)
        step = add(mia, deal)
        mia.ok("patch", f"deal-steps/{step}/", {"is_done": True})
        mia.ok("patch", f"deal-steps/{step}/", {"is_done": True})
        done = DealStep.objects.get()
        assert done.done_by == mia.user
        mia.ok("patch", f"deal-steps/{step}/", {"is_done": False})
        done.refresh_from_db()
        assert (done.done_at, done.done_by) == (None, None)
        rows = mia.ok("get", f"activity/deal/{deal['id']}/")["results"]
        assert [(row["field"], row["old"], row["new"]) for row in rows if row["field"] == "step"] == [
            ("step", "Call", None),
            ("step", None, "Call"),
        ]


class TestWhoseTheyAre:
    def test_the_earliest_first(self, mia, make_deal, clock):
        clock("2026-12-15T12:00:00Z")
        deal = make_deal(mia)
        add(mia, deal, "Whenever")
        step = add(mia, deal, "Late", due_on="2026-12-14")
        answer = mia.ok("get", "deal-steps/mine/")
        assert (len(answer["results"]), answer["total"]) == (2, 2)
        assert answer["results"][0] == {
            "id": step,
            "text": "Late",
            "due_on": date(2026, 12, 14),
            "is_late": True,
            "kind": "",
            "deal": {"id": deal["id"], "name": "New website"},
            "client_name": "Bakery",
        }

    def test_steps_of_someone_who_left(self, admin, mia, noor, make_deal):
        deal = make_deal(mia)
        join(deal, noor)
        add(mia, deal, person_id=str(noor.user.id))
        assert (mine(noor), mine(mia), mine(admin)) == (["Call"], [], [])
        leave(noor)
        assert (mine(mia), mine(admin)) == (["Call"], [])
        assert mia.ok("get", f"deals/{deal['id']}/")["next_step"]["person_name"] == "Mia Diaz"
        leave(mia)
        assert mine(admin) == ["Call"]
        assert admin.ok("get", f"deals/{deal['id']}/")["next_step"]["person_name"] is None
        assert admin.ok("get", f"deals/{deal['id']}/")["owner"]["has_left"] is True
        leave(noor, is_active=True)
        assert (mine(noor), mine(admin)) == (["Call"], [])

    def test_someone_who_cant_open_the_deal_anymore(self, mia, noor, make_deal):
        deal = make_deal(mia)
        join(deal, noor)
        add(mia, deal, person_id=str(noor.user.id))
        WorkspaceMember.objects.filter(member=noor.user).update(money_access="none")
        assert (mine(noor), mine(mia)) == ([], ["Call"])
        WorkspaceMember.objects.filter(member=noor.user).update(money_access="own")
        DealMember.objects.all().delete()
        assert (mine(noor), mine(mia)) == ([], ["Call"])

    def test_closed_deals_are_silent(self, mia, ws, make_deal):
        deal = make_deal(mia)
        add(mia, deal)
        DealStep.objects.create(deal_id=deal["id"], text="Start the work", kind="start_work", person=mia.user)
        Deal.objects.update(stage=stages_of(ws)[-2])
        assert mine(mia) == ["Start the work"]
        Deal.objects.update(stage=stages_of(ws)[-1])
        assert mine(mia) == []


@pytest.fixture
def hour(django_capture_on_commit_callbacks, monkeypatch):
    """What the hourly task does. Emails go out right away."""
    monkeypatch.setattr(send_record_emails, "delay", send_record_emails)

    def run():
        with django_capture_on_commit_callbacks(execute=True):
            remind_of_steps()

    return run


class TestTheMorning:
    @pytest.fixture(autouse=True)
    def tuesday(self, clock):
        clock("2026-12-15T08:00:00Z")

    def test_one_email_with_everything_due(self, mia, make_deal, hour, clock, mailoutbox):
        deal, shop = make_deal(mia), make_deal(mia, name="Shop")
        add(mia, deal, "Call about the date", due_on="2026-12-15")
        add(mia, shop, "Send the brief", due_on="2026-12-11")
        add(mia, deal, "Not yet", due_on="2026-12-18")
        hour()
        [email] = mailoutbox
        assert (email.to, email.subject) == ([mia.user.email], "2 next steps are due")
        text = " ".join(email.body.split())
        assert "Send the brief (Shop, Bakery). Call about the date (New website, Bakery)." in text
        assert "Not yet" not in text
        [message] = Notification.objects.all()
        assert message.data["params"] == {"count": 2, "text": "Send the brief", "deal": "Shop"}
        assert message.data["url"] == "/northside/deals"
        for moment in ("2026-12-15T09:00:00Z", "2026-12-16T08:00:00Z"):
            clock(moment)
            hour()
        assert len(mailoutbox) == 1

    def test_one_step_opens_its_deal(self, mia, make_deal, hour, mailoutbox):
        deal = make_deal(mia)
        add(mia, deal, due_on="2026-12-15")
        hour()
        assert mailoutbox[0].subject == "Next step: Call"
        assert Notification.objects.get().data["url"] == f"/northside/deals/{deal['id']}"

    def test_a_new_date_reminds_again(self, mia, make_deal, hour, clock, mailoutbox):
        step = add(mia, make_deal(mia), due_on="2026-12-15")
        hour()
        mia.ok("patch", f"deal-steps/{step}/", {"due_on": "2026-12-16"})
        clock("2026-12-16T08:00:00Z")
        hour()
        assert len(mailoutbox) == 2

    def test_a_day_off_waits(self, mia, make_deal, hour, clock, mailoutbox):
        add(mia, make_deal(mia), due_on="2026-12-19")
        for day in (19, 20):
            clock(f"2026-12-{day}T08:00:00Z")
            hour()
        assert mailoutbox == []
        clock("2026-12-21T08:00:00Z")
        hour()
        assert len(mailoutbox) == 1

    def test_eight_oclock_is_theirs(self, mia, make_deal, hour, clock, mailoutbox):
        mia.user.user_timezone = "America/New_York"
        mia.user.save()
        add(mia, make_deal(mia), due_on="2026-12-15")
        hour()
        clock("2026-12-15T12:59:00Z")
        hour()
        assert mailoutbox == []
        clock("2026-12-15T13:00:00Z")
        hour()
        assert len(mailoutbox) == 1

    def test_it_reaches_whoever_the_step_fell_to(self, admin, mia, noor, make_deal, hour, mailoutbox):
        deal = make_deal(mia)
        join(deal, noor)
        add(mia, deal, due_on="2026-12-15", person_id=str(noor.user.id))
        leave(noor)
        hour()
        assert [email.to for email in mailoutbox] == [[mia.user.email]]

    def test_each_admin_hears_it_in_their_own_morning(self, admin, mia, person, make_deal, hour, clock, mailoutbox):
        far = person(role=20, name="Ada")
        far.user.user_timezone = "America/New_York"
        far.user.save()
        add(mia, make_deal(mia), due_on="2026-12-15")
        leave(mia)
        for moment in ("15T08", "15T09", "15T13", "15T14", "16T08", "16T13"):
            clock(f"2026-12-{moment}:00:00Z")
            hour()
        assert [email.to for email in mailoutbox] == [[admin.user.email], [far.user.email]]

    def test_an_admin_who_is_free_today_hears_it_later(self, admin, mia, person, make_deal, hour, clock, mailoutbox):
        """Whoever heard it already isn't asked again while the others still wait for their morning."""
        far = person(role=20, name="Ada")
        # Friday evening for one is Saturday morning for the other
        far.user.user_timezone = "Pacific/Auckland"
        far.user.save()
        add(mia, make_deal(mia), due_on="2026-12-18")
        leave(mia)
        for moment in ("18T08", "18T19", "19T08", "20T19", "21T08"):
            clock(f"2026-12-{moment}:00:00Z")
            hour()
        assert sorted(email.to[0] for email in mailoutbox) == sorted([admin.user.email, far.user.email])

    def test_nothing_for_closed_deals_done_steps_or_with_sales_off(self, ws, mia, make_deal, hour, mailoutbox):
        deal = make_deal(mia)
        done = add(mia, deal, "Done", due_on="2026-12-15")
        mia.ok("patch", f"deal-steps/{done}/", {"is_done": True})
        hour()
        add(mia, deal, due_on="2026-12-15")
        turn_off(ws, "sales")
        hour()
        turn_on(ws, "sales")
        Deal.objects.update(stage=stages_of(ws)[-1])
        hour()
        assert mailoutbox == []


@pytest.mark.django_db(transaction=True)
def test_two_workers_send_one(ws, bakery, clock, monkeypatch):
    clock("2026-12-15T08:00:00Z")
    admin, sent = Person(ws.owner), []
    monkeypatch.setattr("plane.utils.deal_steps.notify", lambda receivers, **about: sent.append(about["params"]))
    deal = admin.ok("post", "deals/", {"name": "New website", "client_id": str(bakery.id)})
    add(admin, deal, due_on="2026-12-15")
    now = timezone.now()

    def second():
        remind(ws, now)
        # The other one has it, so this one goes on. The lock below is only there for the helper
        return DealStep.objects.filter(pk=DealStep.objects.get().pk).update(text="Call")

    while_open(lambda: remind(ws, now), second)
    assert len(sent) == 1
