# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Booking people, changing and deleting bookings, one at a time. And what happens when two do it at once."""

from uuid import uuid4

import pytest

from plane.db.models import Booking, Issue, Placeholder, PlanChange, PlanSettings, ProjectMember, RecordActivity
from plane.tests.contract.app.planning.helper import BOOKINGS, SPAN, jan, new, patch, post, remove
from plane.tests.factories import ProjectFactory, ProjectMemberFactory
from plane.tests.team import BASE, client_for, while_open

pytestmark = [pytest.mark.contract, pytest.mark.django_db]


@pytest.fixture
def shop(ws, ana):
    """A second project. The owner runs it, and Ana is in it."""
    row = ProjectFactory(workspace=ws, name="Shop", identifier="SHOP")
    ProjectMemberFactory(project=row, workspace=ws, member=ws.owner, role=20)
    ProjectMemberFactory(project=row, workspace=ws, member=ana, role=15)
    return row


@pytest.fixture
def book_self(ws):
    PlanSettings.objects.create(workspace=ws, can_book_self=True)


def history(client, booking):
    return client.get(f"{BASE}/activity/booking/{booking.id}/").data["results"]


class TestBook:
    def test_book_someone(self, ws, admin, ana, project):
        response = post(admin, new(project, ana))
        assert response.status_code == 201, response.data
        booking = Booking.objects.get()
        assert (booking.user, booking.project, booking.divide, booking.is_firm) == (ana, project, "full", True)
        assert booking.created_by == ws.owner
        [row] = response.data["bookings"]
        assert (row["id"], row["version"]) == (str(booking.id), str(booking.stamp))
        assert (row["hours"], row["can_change"]) == ([480] * 5, True)
        assert (response.data["removed"], response.data["left_out"]) == ([], 0)
        change = PlanChange.objects.get()
        assert response.data["undo"] == {"id": str(change.id), "action": "book", "count": 1}
        [row] = history(admin, booking)
        assert (row["verb"], row["actor"]["name"], row["source"]) == ("created", "Tess Hill", "app")

    def test_several_people_get_their_own(self, ws, admin, ana, marco, project):
        designer = Placeholder.objects.create(workspace=ws, name="Designer")
        response = post(admin, new(project, ana, marco, ana, placeholder_ids=[str(designer.id)]))
        assert response.status_code == 201
        rows = Booking.objects.all()
        assert {(row.user, row.placeholder) for row in rows} == {(ana, None), (marco, None), (None, designer)}
        assert len(rows) == 3
        assert response.data["undo"]["count"] == 3
        assert PlanChange.objects.count() == 1
        assert set(RecordActivity.objects.values_list("source", flat=True)) == {"bulk"}

    def test_hours_per_day_and_total(self, admin, ana, project):
        [row] = post(admin, new(project, ana, divide="per_day", minutes=180)).data["bookings"]
        assert (row["hours"], row["all_minutes"]) == ([180] * 5, 900)
        [row] = post(admin, new(project, ana, divide="total", minutes=1001)).data["bookings"]
        assert row["hours"] == [201, 200, 200, 200, 200]

    def test_everything_else(self, ws, admin, ana, project):
        item = Issue.objects.create(name="Homepage", project=project, workspace=ws)
        data = new(project, ana, is_firm=False, note="Two pages", issue_id=str(item.id), minutes=60)
        [row] = post(admin, data).data["bookings"]
        assert (row["is_firm"], row["note"], row["work_item"]["id"]) == (False, "Two pages", str(item.id))
        # Full days need no number
        assert row["minutes"] is None

    def test_days_outside_the_screen(self, admin, ana, project):
        response = post(admin, new(project, ana), span="?first=2027-03-01&days=14")
        [row] = response.data["bookings"]
        assert (row["from"], row["hours"], row["all_minutes"]) == (0, [], 2400)

    def test_a_bad_span_saves_nothing(self, admin, ana, project):
        assert post(admin, new(project, ana), span="?first=2027-03-01&days=0").status_code == 400
        assert not Booking.objects.exists()

    def test_without_a_span(self, admin, ana, project):
        """Two weeks from today."""
        response = post(admin, new(project, ana), span="")
        assert response.status_code == 201
        assert response.data["bookings"][0]["hours"] == [480] * 5

    def test_overbooking_is_fine(self, admin, ana, project):
        for _ in range(3):
            assert post(admin, new(project, ana, divide="per_day", minutes=600)).status_code == 201


PICK_DAYS, PICK_WHO = "Pick a first and a last day.", "Pick who you're booking."
FILL_IN, TOO_LONG_A_DAY = "Fill in the hours.", "A day has at most 24 hours."
NOT_ON_THE_TEAM = "Pick someone from your team."


class TestBadValues:
    @pytest.mark.parametrize(
        "fields, message",
        [
            ({"first_day": None}, PICK_DAYS),
            ({"first_day": "soon"}, PICK_DAYS),
            ({"last_day": "2027-13-01"}, PICK_DAYS),
            ({"first_day": "0001-01-01"}, PICK_DAYS),
            ({"first_day": "2027-01-09"}, "The last day is before the first one."),
            ({"last_day": "2029-01-04"}, "A booking can be up to two years long."),
            ({"divide": "total"}, FILL_IN),
            ({"divide": "per_day", "minutes": None}, FILL_IN),
            ({"divide": "per_day", "minutes": 0}, FILL_IN),
            ({"divide": "total", "minutes": -60}, FILL_IN),
            ({"divide": "total", "minutes": "many"}, FILL_IN),
            ({"divide": "per_day", "minutes": 1441}, TOO_LONG_A_DAY),
            ({"divide": "total", "minutes": 5 * 1440 + 1}, TOO_LONG_A_DAY),
            ({"divide": "total", "minutes": 10**12}, TOO_LONG_A_DAY),
            ({"divide": "half"}, "Pick full days, hours a day or a total."),
            ({"user_ids": []}, PICK_WHO),
            ({"user_ids": None}, PICK_WHO),
            ({"user_ids": ["ana"]}, PICK_WHO),
            ({"user_ids": [str(uuid4()) for _ in range(51)]}, "Pick up to 50 people at a time."),
            ({"project_id": None}, "Pick a project."),
            ({"project_id": "web"}, "Pick a project."),
            ({"note": "x" * 501}, "Keep the note under 500 characters."),
            ({"is_firm": "perhaps"}, "Pick firm or maybe."),
            ({"issue_id": "WEB-1"}, "Pick a work item from this project."),
        ],
    )
    def test_every_bad_value(self, admin, ana, project, fields, message):
        response = post(admin, {**new(project, ana), **fields})
        assert (response.status_code, response.data) == (400, {"error": message})
        assert not Booking.objects.exists() and not PlanChange.objects.exists()

    @pytest.mark.parametrize("data", [[], "x", 5])
    def test_a_body_that_is_no_object(self, admin, data):
        assert post(admin, data).status_code == 400

    def test_two_years_are_fine(self, admin, ana, project):
        assert post(admin, new(project, ana, last_day="2029-01-03")).status_code == 201

    def test_no_working_day(self, admin, ana, project):
        weekend = {"first_day": "2027-01-09", "last_day": "2027-01-10"}
        response = post(admin, new(project, ana, **weekend))
        assert (response.status_code, response.data) == (
            400,
            {"error": "Ana Berg doesn't work on these days. Pick other ones."},
        )

    def test_no_working_day_names_who(self, ws, admin, ana, marco, lead, project, away):
        for day in range(4, 9):
            away(ana, jan(day))
            away(lead, jan(day))
        response = post(admin, new(project, ana, marco))
        assert response.data == {"error": "Ana Berg doesn't work on these days. Pick other ones."}
        response = post(admin, new(project, marco, ana, lead))
        assert response.data == {"error": "Ana Berg and Lena Roth don't work on these days. Pick other ones."}
        assert not Booking.objects.exists()

    def test_only_the_team(self, ws, admin, person, project, ana, leave):
        guest = person("Gina Wolf", role=5, projects=[project])
        bot = person("Robo Bot", is_bot=True)
        leave(ws, ana)
        for user in (guest, bot, ana):
            response = post(admin, new(project, user))
            assert (response.status_code, response.data) == (400, {"error": NOT_ON_THE_TEAM})

    def test_closed_project(self, admin, ana, project, clock):
        project.archived_at = clock()
        project.save()
        response = post(admin, new(project, ana))
        assert (response.status_code, response.data) == (400, {"error": "This project is closed. Pick another one."})

    def test_work_item_from_another_project(self, ws, other_ws, admin, ana, project, shop):
        theirs = ProjectFactory(workspace=other_ws, name="Theirs", identifier="THR")
        near = Issue.objects.create(name="Shelf", project=shop, workspace=ws)
        far = Issue.objects.create(name="Secret", project=theirs, workspace=other_ws)
        response = post(admin, new(project, ana, issue_id=str(near.id)))
        assert (response.status_code, response.data) == (400, {"error": "Pick a work item from this project."})
        assert post(admin, new(project, ana, issue_id=str(far.id))).status_code == 404
        near.project = project
        near.save()
        near.delete()
        assert post(admin, new(project, ana, issue_id=str(near.id))).status_code == 404


class TestAddingPeople:
    def test_says_so_first(self, ws, admin, person, project):
        nora = person("Nora Lind")
        response = post(admin, new(project, nora))
        assert response.status_code == 409
        assert response.data == {
            "error": "Nora Lind isn't on Website yet. Booking them adds them to the project.",
            "code": "adds_people",
            "people": [{"id": str(nora.id), "name": "Nora Lind"}],
        }
        assert not Booking.objects.exists()
        assert not ProjectMember.objects.filter(member=nora).exists()
        assert post(admin, new(project, nora, add_people=True)).status_code == 201
        assert ProjectMember.objects.get(member=nora, project=project).role == 15

    def test_names_all_of_them(self, admin, ana, person, project):
        nora, omar = person("Nora Lind"), person("Omar Sy")
        response = post(admin, new(project, ana, nora, omar))
        assert response.data["error"] == (
            "Nora Lind and Omar Sy aren't on Website yet. Booking them adds them to the project."
        )
        assert [row["name"] for row in response.data["people"]] == ["Nora Lind", "Omar Sy"]

    def test_roles(self, ws, admin, person, project):
        """An admin of the workspace is one in its projects too. A project guest couldn't log time."""
        boss, guest, former = person("Mia Diaz", role=20), person("Omar Sy"), person("Nora Lind")
        ProjectMemberFactory(project=project, workspace=ws, member=guest, role=5)
        # Used to run the project. Coming back this way doesn't make her an admin again
        ProjectMemberFactory(project=project, workspace=ws, member=former, role=20, is_active=False)
        response = post(admin, new(project, boss, guest, former))
        assert [row["name"] for row in response.data["people"]] == ["Mia Diaz", "Nora Lind", "Omar Sy"]
        assert post(admin, new(project, boss, guest, former, add_people=True)).status_code == 201
        rows = ProjectMember.objects.filter(project=project, member__in=[boss, guest, former])
        assert {row.member: (row.role, row.is_active) for row in rows} == {
            boss: (20, True),
            guest: (15, True),
            former: (15, True),
        }
        assert len(rows) == 3

    def test_sends_the_usual_email(self, admin, person, project, monkeypatch, django_capture_on_commit_callbacks):
        from plane.bgtasks.project_add_user_email_task import project_add_user_email

        sent = []
        monkeypatch.setattr(project_add_user_email, "delay", lambda *values: sent.append(values))
        with django_capture_on_commit_callbacks(execute=True):
            post(admin, new(project, person("Nora Lind"), add_people=True))
        [(_, member_id, _)] = sent
        assert ProjectMember.objects.get(pk=member_id).member.first_name == "Nora"

    @pytest.mark.django_db(transaction=True)
    def test_two_book_the_same_newcomer_at_once(self, admin, ws, person, project):
        nora = person("Nora Lind")

        def book_nora():
            return post(client_for(ws.owner), new(project, nora, add_people=True)).status_code

        assert while_open(book_nora, book_nora) == (201, 201)
        assert ProjectMember.objects.filter(member=nora, project=project).count() == 1
        assert Booking.objects.count() == 2


class TestChange:
    def test_change_everything(self, ws, admin, ana, marco, project, shop, book):
        ProjectMemberFactory(project=shop, workspace=ws, member=marco, role=15)
        booking = book(ana, note="Old")
        response = patch(
            admin,
            booking,
            user_id=str(marco.id),
            project_id=str(shop.id),
            first_day="2027-01-05",
            last_day="2027-01-06",
            divide="per_day",
            minutes=120,
            is_firm=False,
            note="New",
        )
        assert response.status_code == 200, response.data
        [row] = response.data["bookings"]
        assert (row["user_id"], row["project_id"], row["note"]) == (str(marco.id), str(shop.id), "New")
        assert (row["first_day"], row["from"], row["hours"], row["is_firm"]) == (jan(5), 1, [120, 120], False)
        assert row["version"] != str(booking.stamp)
        booking.refresh_from_db()
        assert row["version"] == str(booking.stamp)
        assert (booking.created_by, booking.updated_by) == (ws.owner, ws.owner)
        rows = {row["field"]: (row["old"], row["new"]) for row in history(admin, booking)}
        assert rows == {
            "person": ({"id": str(ana.id), "name": "Ana Berg"}, {"id": str(marco.id), "name": "Marco Ruiz"}),
            "project": ({"id": str(project.id), "name": "Website"}, {"id": str(shop.id), "name": "Shop"}),
            "first_day": ("2027-01-04", "2027-01-05"),
            "last_day": ("2027-01-08", "2027-01-06"),
            "divide": ("full", "per_day"),
            "minutes": (None, 120),
            "is_firm": (True, False),
            "note": ("Old", "New"),
        }

    def test_nothing_changed(self, admin, ana, book):
        booking = book(ana)
        response = patch(admin, booking, note="", first_day="2027-01-04")
        assert response.status_code == 200
        assert response.data["bookings"][0]["version"] == str(booking.stamp)
        assert not RecordActivity.objects.exists() and not PlanChange.objects.exists()

    def test_to_a_placeholder_and_back(self, ws, admin, ana, book):
        booking, designer = book(ana), Placeholder.objects.create(workspace=ws, name="Designer")
        [row] = patch(admin, booking, placeholder_id=str(designer.id)).data["bookings"]
        assert (row["user_id"], row["placeholder_id"]) == (None, str(designer.id))
        booking.refresh_from_db()
        [row] = patch(admin, booking, user_id=str(ana.id), placeholder_id=None).data["bookings"]
        assert (row["user_id"], row["placeholder_id"]) == (str(ana.id), None)

    def test_nobody_or_two(self, ws, admin, ana, book):
        booking, designer = book(ana), Placeholder.objects.create(workspace=ws, name="Designer")
        for fields in ({"user_id": None}, {"user_id": str(ana.id), "placeholder_id": str(designer.id)}):
            response = patch(admin, booking, **fields)
            assert (response.status_code, response.data) == (400, {"error": PICK_WHO})

    def test_hours_go_along_with_how_they_are_divided(self, admin, ana, book):
        booking = book(ana, divide="per_day", minutes=120)
        assert patch(admin, booking, divide="full").data["bookings"][0]["minutes"] is None
        booking.refresh_from_db()
        assert patch(admin, booking, divide="total").data == {"error": FILL_IN}
        assert patch(admin, booking, divide="total", minutes=600).data["bookings"][0]["all_minutes"] == 600

    def test_another_project_drops_the_work_item(self, ws, admin, ana, project, shop, book):
        item = Issue.objects.create(name="Homepage", project=project, workspace=ws)
        booking = book(ana, issue=item)
        assert patch(admin, booking, project_id=str(shop.id)).data["bookings"][0]["work_item"] is None
        booking.refresh_from_db()
        assert booking.issue is None

    def test_a_note_on_an_old_booking(self, ws, admin, ana, book, away):
        """Whatever isn't touched isn't checked again: she's away by now, or not on the project anymore."""
        booking = book(ana)
        for day in range(4, 9):
            away(ana, jan(day))
        ProjectMember.objects.filter(member=ana).update(is_active=False)
        assert patch(admin, booking, note="Still").status_code == 200
        assert not ProjectMember.objects.get(member=ana).is_active

    def test_someone_who_left(self, ws, admin, ana, marco, book, leave):
        booking = book(ana)
        leave(ws, ana)
        assert patch(admin, booking, last_day="2027-01-05").data == {"error": NOT_ON_THE_TEAM}
        assert patch(admin, booking, user_id=str(marco.id)).status_code == 200

    def test_closed_project_can_be_left(self, admin, ana, project, shop, book, clock):
        booking = book(ana)
        project.archived_at = clock()
        project.save()
        assert patch(admin, booking, last_day="2027-01-05").data == {
            "error": "This project is closed. Pick another one."
        }
        assert patch(admin, booking, project_id=str(shop.id)).status_code == 200

    @pytest.mark.parametrize("version", [None, "", "x"])
    def test_needs_a_version(self, admin, ana, book, version):
        booking = book(ana)
        data = {"note": "x"} if version is None else {"note": "x", "version": version}
        response = admin.patch(f"{BOOKINGS}{booking.id}/{SPAN}", data, format="json")
        assert response.status_code == 400
        assert Booking.objects.get().note == ""


class TestDelete:
    def test_delete(self, admin, ana, book):
        booking = book(ana)
        response = remove(admin, booking)
        assert response.status_code == 200
        assert (response.data["bookings"], response.data["removed"]) == ([], [str(booking.id)])
        assert response.data["undo"]["action"] == "delete"
        assert not Booking.objects.exists()
        assert RecordActivity.objects.get().verb == "deleted"

    def test_on_a_closed_project(self, admin, ana, project, book, clock):
        booking = book(ana)
        project.archived_at = clock()
        project.save()
        assert remove(admin, booking).status_code == 200


class TestSomeoneWasFaster:
    def test_changed(self, admin, as_lead, ana, book):
        booking = book(ana)
        assert patch(as_lead, booking, last_day="2027-01-06").status_code == 200
        for response in (patch(admin, booking, last_day="2027-01-07"), remove(admin, booking)):
            assert response.status_code == 409
            assert response.data == {
                "error": "Lena Roth changed this booking a moment ago. We've loaded it again.",
                "code": "changed",
            }
        assert Booking.objects.get().last_day == jan(6)

    def test_deleted(self, admin, as_lead, ana, book):
        booking = book(ana)
        remove(as_lead, booking)
        for response in (patch(admin, booking, last_day="2027-01-07"), remove(admin, booking)):
            assert response.status_code == 409
            assert response.data == {
                "error": "This booking isn't there anymore. We've loaded the plan again.",
                "code": "gone",
            }

    @pytest.mark.django_db(transaction=True)
    def test_two_at_once(self, ws, ana, lead, book):
        booking = book(ana)
        first, second = while_open(
            lambda: patch(client_for(ws.owner), booking, last_day="2027-01-06"),
            lambda: patch(client_for(lead), booking, last_day="2027-01-07"),
        )
        assert (first.status_code, second.status_code) == (200, 409)
        assert second.data["error"] == "Tess Hill changed this booking a moment ago. We've loaded it again."
        assert Booking.objects.get().last_day == jan(6)

    @pytest.mark.django_db(transaction=True)
    def test_one_deletes_while_the_other_changes(self, ws, ana, lead, book):
        booking = book(ana)
        first, second = while_open(
            lambda: remove(client_for(ws.owner), booking),
            lambda: patch(client_for(lead), booking, last_day="2027-01-07"),
        )
        assert (first.status_code, second.status_code, second.data["code"]) == (200, 409, "gone")
        assert not Booking.objects.exists()


ONLY_YOURS = "You can only change bookings on projects you run."
SWITCHED_OFF = "Ask an admin to turn on booking yourself."


class TestWhoMayBook:
    def test_a_member(self, as_marco, ana, marco, project, book):
        for user, message in ((ana, ONLY_YOURS), (marco, SWITCHED_OFF)):
            response = post(as_marco, new(project, user))
            assert (response.status_code, response.data) == (403, {"error": message})
            for response in (patch(as_marco, book(user), note="x"), remove(as_marco, book(user))):
                assert (response.status_code, response.data) == (403, {"error": message})
        assert set(Booking.objects.values_list("note", flat=True)) == {""}

    def test_whoever_runs_the_project(self, ws, as_lead, ana, person, project, shop, book):
        designer = Placeholder.objects.create(workspace=ws, name="Designer")
        assert post(as_lead, new(project, ana, placeholder_ids=[str(designer.id)])).status_code == 201
        # Anyone on the team, also who isn't on the project yet
        nora = person("Nora Lind")
        assert post(as_lead, new(project, nora)).status_code == 409
        assert post(as_lead, new(project, nora, add_people=True)).status_code == 201
        booking = book(ana)
        assert patch(as_lead, booking, note="x").status_code == 200
        booking.refresh_from_db()
        # Not on, or to, a project someone else runs
        assert post(as_lead, new(shop, ana)).data == {"error": ONLY_YOURS}
        assert patch(as_lead, booking, project_id=str(shop.id)).status_code == 403
        assert patch(as_lead, book(ana, project=shop), project_id=str(project.id)).status_code == 403

    def test_an_admin_who_is_not_in_the_project(self, person, ana, secret, book):
        boss = client_for(person("Mia Diaz", role=20))
        assert post(boss, new(secret, ana, add_people=True)).status_code == 201

    def test_booking_yourself(self, ws, as_marco, ana, marco, project, shop, book, book_self):
        assert post(as_marco, new(project, marco)).status_code == 201
        own = book(marco)
        assert patch(as_marco, own, last_day="2027-01-05").status_code == 200
        own.refresh_from_db()
        # Not someone else, not handed to someone else, not somewhere they aren't
        assert post(as_marco, new(project, ana)).status_code == 403
        assert post(as_marco, new(project, marco, ana)).status_code == 403
        assert patch(as_marco, own, user_id=str(ana.id)).status_code == 403
        assert patch(as_marco, own, project_id=str(shop.id)).data == {"error": ONLY_YOURS}
        assert post(as_marco, new(shop, marco, add_people=True)).status_code == 403
        assert not ProjectMember.objects.filter(member=marco, project=shop).exists()
        assert patch(as_marco, book(ana), user_id=str(marco.id)).status_code == 403
        assert remove(as_marco, own).status_code == 200

    def test_a_project_guest_cannot_book_themselves(self, ws, person, project, book_self):
        guest = person("Omar Sy")
        ProjectMemberFactory(project=project, workspace=ws, member=guest, role=5)
        assert post(client_for(guest), new(project, guest, add_people=True)).status_code == 403
        assert ProjectMember.objects.get(member=guest).role == 5

    def test_private_projects_do_not_exist_for_others(self, as_lead, ana, secret, book):
        booking = book(ana, project=secret)
        gone = book(ana, project=secret)
        gone.delete()
        for response in (
            post(as_lead, new(secret, ana)),
            patch(as_lead, booking, note="x"),
            remove(as_lead, booking),
            patch(as_lead, booking, version=uuid4(), note="x"),
            patch(as_lead, gone, note="x"),
            patch(as_lead, book(ana), project_id=str(secret.id)),
        ):
            assert response.status_code == 404
            assert "Hush" not in str(response.data)

    def test_hidden_maybe_bookings_do_not_exist_either(self, ws, marco, as_marco, ana, book):
        PlanSettings.objects.create(workspace=ws, shows_maybe=False, can_book_self=True)
        assert patch(as_marco, book(marco, is_firm=False), note="x").status_code == 404


class TestHistory:
    def test_hides_private_projects(self, ws, admin, as_marco, ana, project, secret, book):
        ProjectMemberFactory(project=secret, workspace=ws, member=ana, role=15)
        item = Issue.objects.create(name="Hush page", project=secret, workspace=ws)
        booking = book(ana, project=secret, note="About the merger", issue=item)
        assert patch(admin, booking, project_id=str(project.id), note="Homepage").status_code == 200
        rows = history(as_marco, booking)
        assert {row["field"]: (row["old"], row["new"]) for row in rows} == {
            "project": (None, {"id": str(project.id), "name": "Website"}),
            "work_item": (None, None),
            "note": (None, "Homepage"),
        }
        for hidden in ("Hush", "HUSH", "merger", str(secret.id), str(item.id)):
            assert hidden not in str(rows)

    def test_names_work_items_by_their_key(self, ws, admin, ana, project, book):
        """Not everyone who reads the plan can open the work item."""
        item = Issue.objects.create(name="Homepage design", project=project, workspace=ws)
        booking = book(ana)
        patch(admin, booking, issue_id=str(item.id))
        [row] = history(admin, booking)
        assert (row["field"], row["new"]) == ("work_item", {"id": str(item.id), "name": "WEB-1"})

    def test_hides_a_work_item_that_moved_to_a_private_project(self, ws, admin, as_marco, ana, project, secret, book):
        item = Issue.objects.create(name="Hush page", project=project, workspace=ws)
        booking = book(ana, issue=item)
        Issue.objects.filter(pk=item.pk).update(project=secret)
        assert patch(admin, booking, issue_id=None).status_code == 200
        [row] = history(as_marco, booking)
        assert (row["field"], row["old"], row["new"]) == ("work_item", None, None)

    def test_hides_a_project_that_is_private_by_now(self, ws, admin, as_marco, ana, marco, project, shop, book):
        """Everything written while the booking was on it: its name, its work items and the notes."""
        item = Issue.objects.create(name="Shop page", project=shop, workspace=ws)
        booking = book(ana, project=shop, note="older secret")
        patch(admin, booking, note="old secret", issue_id=str(item.id), minutes=60, divide="per_day")
        booking.refresh_from_db()
        patch(admin, booking, project_id=str(project.id), note="Homepage")
        booking.refresh_from_db()
        patch(admin, booking, note="Homepage, second round")
        everything = history(as_marco, booking)
        assert {"name": "Shop", "id": str(shop.id)} in [row["old"] for row in everything]
        shop.network = 0
        shop.save()
        rows = history(as_marco, booking)
        assert len(rows) == len(everything)
        for hidden in ("Shop", "SHOP", "secret", str(shop.id), str(item.id)):
            assert hidden not in str(rows)
        assert [(row["old"], row["new"]) for row in rows if row["field"] == "note"] == [
            ("Homepage", "Homepage, second round"),
            (None, "Homepage"),
            (None, None),
        ]
        assert {"divide", "minutes"} <= {row["field"] for row in rows}
        assert "old secret" in str(history(admin, booking))
        ProjectMemberFactory(project=shop, workspace=ws, member=marco, role=15)
        assert "old secret" in str(history(as_marco, booking))

    def test_hides_what_happened_while_it_was_a_hidden_maybe(self, ws, admin, as_marco, as_lead, ana, project, book):
        PlanSettings.objects.create(workspace=ws, shows_maybe=False)
        made = post(admin, new(project, ana, is_firm=False, note="a")).data["bookings"][0]
        booking = Booking.objects.get(pk=made["id"])
        for fields in ({"note": "Deal at risk"}, {"note": "fine", "is_firm": True}, {"note": "On track"}):
            assert patch(admin, booking, **fields).status_code == 200
            booking.refresh_from_db()
        rows = history(as_marco, booking)
        assert {(row["field"], str(row["old"]), str(row["new"])) for row in rows} == {
            ("note", "fine", "On track"),
            ("note", "None", "fine"),
            ("is_firm", "False", "True"),
        }
        data = as_marco.get(f"{BASE}/activity/booking/{booking.id}/").data
        assert data["total"] == 3
        for client in (admin, as_lead):
            assert "Deal at risk" in str(history(client, booking))
        PlanSettings.objects.update(shows_maybe=True)
        assert "Deal at risk" in str(history(as_marco, booking))

    def test_a_private_booking_has_none_for_others(self, as_marco, ana, secret, book):
        assert as_marco.get(f"{BASE}/activity/booking/{book(ana, project=secret).id}/").status_code == 404

    def test_event(self, admin, ana, project, book, events):
        booking = book(ana)
        [event] = events(lambda: patch(admin, booking, last_day="2027-01-07"))
        assert (event["record_type"], event["verb"], event["source"]) == ("booking", "updated", "app")
        assert event["changes"] == [{"field": "last_day", "old": "2027-01-08", "new": "2027-01-07", "is_money": False}]
