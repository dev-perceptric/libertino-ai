# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Holiday calendars: they fill in by themselves, keep what was changed by hand, and stay in their workspace."""

import socket
from datetime import date

import pytest

from plane.bgtasks import holidays_task
from plane.bgtasks.holidays_task import fill_holidays
from plane.db.models import Holiday, HolidayCalendar, WorkingHours
from plane.tests.team import BASE, OTHER, client_for, while_open
from plane.utils.public_holidays import change_country, countries, days_of, fill, regions
from plane.utils.working_time import minutes_on

pytestmark = [pytest.mark.contract, pytest.mark.django_db]

URL = f"{BASE}/holiday-calendars/"
TODAY = date(2026, 12, 22)


@pytest.fixture(autouse=True)
def today(monkeypatch):
    for name in ("plane.app.views.holidays.today_of", "plane.app.views.working_hours.today_of"):
        monkeypatch.setattr(name, lambda user: TODAY)


@pytest.fixture
def calendar(ws):
    def make(country="PL", region="", workspace=ws, years=(2026, 2027), **fields):
        row = HolidayCalendar.objects.create(
            workspace=workspace, name=country, country=country, region=region, **{"is_default": True, **fields}
        )
        for year in years:
            fill(row, year)
        return row

    return make


def day_of(row, day):
    return Holiday.objects.get(calendar=row, date=day)


def dates(row):
    return set(Holiday.objects.filter(calendar=row, is_removed=False).values_list("date", flat=True))


class TestDays:
    def test_countries_and_regions(self):
        assert {"PL", "DE", "US", "NZ"} <= set(countries())
        assert countries() == sorted(countries())
        assert all(len(code) == 2 for code in countries())
        assert {"code": "BY", "name": "Bayern"} in regions("DE", 2027)
        # Every region of Poland has the same days
        assert regions("PL", 2027) == []

    def test_a_region_adds_its_own_days(self, calendar):
        assert date(2027, 1, 6) in dates(calendar("DE", "BY"))
        assert date(2027, 1, 6) not in dates(calendar("DE", "BE", is_default=False))

    def test_names_are_in_the_language_of_the_country(self):
        assert (date(2027, 1, 6), "Heilige Drei Könige") in days_of("DE", "BY", 2027)
        assert days_of("DE", "BY", 2027) == sorted(days_of("DE", "BY", 2027))

    def test_no_request_leaves_the_server(self, monkeypatch):
        def refuse(*args, **kwargs):
            raise AssertionError("A request went out")

        monkeypatch.setattr(socket, "getaddrinfo", refuse)
        assert days_of("FR", "", 2027)

    def test_filling_twice_adds_nothing(self, calendar):
        row = calendar()
        before = Holiday.objects.count()
        fill(row, 2027)
        fill(row, 2026)
        assert (Holiday.objects.count(), row.filled_to) == (before, 2027)

    def test_removed_stays_removed(self, calendar):
        """Also next year, when Easter is on another day."""
        row = calendar()
        Holiday.objects.filter(calendar=row, date=date(2027, 3, 29)).update(is_removed=True)
        fill(row, 2027)
        fill(row, 2028)
        assert day_of(row, date(2027, 3, 29)).is_removed
        assert day_of(row, date(2028, 4, 17)).is_removed
        assert not day_of(row, date(2028, 1, 6)).is_removed

    def test_days_with_the_same_name_keep_their_own_marks(self, calendar):
        """Turkey gives the three days of Ramazan Bayramı one name."""
        row = calendar("TR")

        def feast(year):
            rows = Holiday.objects.filter(calendar=row, date__year=year, name="Ramazan Bayramı").order_by("date")
            return [(day.is_removed, day.is_half_day) for day in rows]

        first, second, last = Holiday.objects.filter(calendar=row, date__year=2027, name="Ramazan Bayramı").values_list(
            "pk", flat=True
        )
        Holiday.objects.filter(pk=first).update(is_removed=True)
        Holiday.objects.filter(pk=last).update(is_half_day=True)
        fill(row, 2028)
        assert feast(2028) == [(True, False), (False, False), (False, True)]
        change_country(row, "TR", "", TODAY)
        assert feast(2027) == feast(2028) == [(True, False), (False, False), (False, True)]

    def test_all_days_of_a_name_removed_stay_removed_when_there_are_more(self, calendar):
        """2033 has the feast twice, in January and in December. Those dates are estimated, and the names say so."""
        row = calendar("TR", years=(2031, 2032))
        name = "Ramazan Bayramı"
        Holiday.objects.filter(calendar=row, name=name).update(is_removed=True)
        fill(row, 2033)
        days = Holiday.objects.filter(calendar=row, date__year=2033, name__startswith=name)
        assert days.count() == 6
        assert all(day.is_removed for day in days)

    def test_a_half_day_stays_half_next_year(self, calendar):
        row = calendar()
        Holiday.objects.filter(calendar=row, date=date(2027, 1, 6)).update(is_half_day=True)
        fill(row, 2028)
        assert day_of(row, date(2028, 1, 6)).is_half_day
        assert not day_of(row, date(2028, 1, 1)).is_half_day

    def test_a_day_with_another_name_keeps_its_marks_too(self, calendar):
        row = calendar()
        Holiday.objects.filter(calendar=row, date=date(2027, 1, 6)).update(name="Epiphany", is_removed=True)
        Holiday.objects.filter(calendar=row, date=date(2027, 5, 1)).update(name="May day", is_half_day=True)
        fill(row, 2028)
        assert day_of(row, date(2028, 1, 6)).is_removed
        assert day_of(row, date(2028, 5, 1)).is_half_day

    def test_an_own_day_is_for_that_date_only_and_wins(self, calendar):
        row = calendar()
        Holiday.objects.create(calendar=row, workspace=row.workspace, date=date(2028, 1, 6), name="Team day")
        Holiday.objects.create(calendar=row, workspace=row.workspace, date=date(2027, 7, 2), name="Summer party")
        fill(row, 2028)
        assert day_of(row, date(2028, 1, 6)).name == "Team day"
        assert date(2028, 7, 2) not in dates(row)

    def test_changing_the_region_keeps_own_days_and_last_year(self, calendar):
        row = calendar("DE", "BY", years=(2025, 2026, 2027))
        Holiday.objects.filter(calendar=row, date=date(2027, 3, 29)).update(is_removed=True)
        Holiday.objects.create(calendar=row, workspace=row.workspace, date=date(2026, 12, 24), name="Closed")
        change_country(row, "DE", "BE", TODAY)
        found = dates(row)
        assert date(2025, 1, 6) in found
        assert date(2026, 1, 6) not in found and date(2027, 1, 6) not in found
        # Women's day, only in Berlin
        assert date(2027, 3, 8) in found
        assert date(2026, 12, 24) in found
        assert day_of(row, date(2027, 3, 29)).is_removed

    def test_the_daily_task_fills_the_new_year(self, calendar, monkeypatch):
        row, broken = calendar(), calendar("XX", is_default=False, years=())
        monkeypatch.setattr(holidays_task, "latest_date", lambda: date(2027, 1, 1))
        logged = []
        monkeypatch.setattr(holidays_task, "log_exception", logged.append)
        fill_holidays()
        assert date(2028, 1, 6) in dates(row)
        before = Holiday.objects.count()
        fill_holidays()
        assert Holiday.objects.count() == before
        # One that can't be filled doesn't stop the others
        assert len(logged) == 2
        assert dates(broken) == set()


class TestEndpoints:
    def make(self, admin, **fields):
        return admin.post(URL, {"name": "Germany", "country": "DE", "region": "BY", **fields}, format="json")

    def test_new_calendar_fills_this_year_and_the_next(self, admin):
        response = self.make(admin, name=" Poland ", country="PL", region="")
        assert response.status_code == 201
        row = HolidayCalendar.objects.get()
        assert {key: value for key, value in response.data.items() if key != "days"} == {
            "id": str(row.id),
            "name": "Poland",
            "country": "PL",
            "region": "",
            "region_name": "",
            "is_default": True,
            "people": 1,
        }
        assert {day["date"].year for day in response.data["days"]} == {2026, 2027}
        [epiphany] = [day for day in response.data["days"] if day["date"] == date(2027, 1, 6)]
        assert epiphany == {
            "id": str(day_of(row, date(2027, 1, 6)).id),
            "date": date(2027, 1, 6),
            "name": "Święto Trzech Króli",
            "is_half_day": False,
            "is_from_country": True,
            "is_removed": False,
        }
        # Only the first one becomes the default
        assert self.make(admin).data["is_default"] is False

    def test_list(self, ws, admin, person, calendar):
        germany = calendar("DE", "BY")
        poland = calendar("PL", is_default=False)
        marco = person()
        person(role=5)
        WorkingHours.objects.create(
            workspace=ws, user=marco, starts_on=date(2026, 1, 1), minutes=[480] * 5 + [0, 0], calendar=poland
        )
        response = admin.get(URL)
        assert response.data["can_edit"] is True
        assert [(row["name"], row["people"], row["region_name"]) for row in response.data["calendars"]] == [
            ("DE", 1, "Bayern"),
            ("PL", 1, ""),
        ]
        day_of(poland, date(2027, 1, 6)).delete()
        day = day_of(poland, date(2027, 1, 1))
        day.is_removed = True
        day.save()
        seen = client_for(marco).get(URL).data
        assert seen["can_edit"] is False
        assert [row["id"] for row in seen["calendars"]] == [str(poland.id)]
        # Members don't get removed days or how many people follow it
        assert "people" not in seen["calendars"][0]
        assert date(2027, 1, 1) not in [row["date"] for row in seen["calendars"][0]["days"]]
        assert [row["id"] for row in client_for(person("Nora Lind")).get(URL).data["calendars"]] == [str(germany.id)]

    def test_list_costs_the_same_for_more_calendars(self, admin, calendar, django_assert_max_num_queries):
        calendar()
        for country in ("DE", "FR", "SE"):
            calendar(country, is_default=False)
        with django_assert_max_num_queries(10):
            admin.get(URL)

    def test_nothing_yet(self, admin):
        assert admin.get(URL).data == {"can_edit": True, "calendars": []}

    def test_countries(self, admin):
        response = admin.get(f"{URL}countries/")
        assert "PL" in response.data["countries"] and response.data["regions"] == []
        response = admin.get(f"{URL}countries/?country=DE")
        assert {"code": "BY", "name": "Bayern"} in response.data["regions"]
        assert admin.get(f"{URL}countries/?country=XX").data["regions"] == []

    def test_unknown_country_or_region_is_400(self, admin, calendar):
        for fields, text in (
            ({"country": "XX"}, "Pick a country from the list."),
            ({"country": None}, "Pick a country from the list."),
            ({"region": "XX"}, "Pick a region from the list."),
            ({"country": "PL"}, "Pick a region from the list."),
            ({"name": " "}, "Give the calendar a name."),
        ):
            response = self.make(admin, **fields)
            assert (response.status_code, response.data) == (400, {"error": text})
        assert not HolidayCalendar.objects.exists()

    def test_change_name_region_and_default(self, admin, calendar):
        first, second = calendar("DE", "BY"), calendar("PL", is_default=False)
        response = admin.patch(f"{URL}{first.id}/", {"name": "Berlin", "region": "BE"}, format="json")
        assert (response.data["name"], response.data["region_name"]) == ("Berlin", "Berlin")
        assert date(2027, 3, 8) in dates(first) and date(2027, 1, 6) not in dates(first)
        assert admin.patch(f"{URL}{second.id}/", {"is_default": True}, format="json").data["is_default"] is True
        assert HolidayCalendar.objects.get(is_default=True) == second
        response = admin.patch(f"{URL}{second.id}/", {"is_default": False}, format="json")
        assert (response.status_code, response.data) == (400, {"error": "Make another calendar the default first."})
        # Another country without a region drops the old region
        response = admin.patch(f"{URL}{first.id}/", {"country": "FR"}, format="json")
        assert (response.status_code, response.data["region"]) == (200, "")

    def test_delete_rules(self, ws, admin, person, calendar):
        first, second = calendar("DE", "BY"), calendar("PL", is_default=False)
        response = admin.delete(f"{URL}{first.id}/")
        assert (response.status_code, response.data) == (400, {"error": "Make another calendar the default first."})
        for name in ("Mia Diaz", "Nora Lind", "Ivo Kern"):
            WorkingHours.objects.create(
                workspace=ws, user=person(name), starts_on=TODAY, minutes=[480] * 7, calendar=second
            )
        response = admin.delete(f"{URL}{second.id}/")
        text = "3 people follow this calendar. Give them another one first."
        assert (response.status_code, response.data) == (400, {"error": text})
        WorkingHours.objects.exclude(user__first_name="Mia").delete()
        assert admin.delete(f"{URL}{second.id}/").data["error"].startswith("1 person follows this calendar.")
        WorkingHours.objects.all().delete()
        assert admin.delete(f"{URL}{second.id}/").status_code == 204
        assert admin.delete(f"{URL}{first.id}/").status_code == 204
        assert not HolidayCalendar.objects.exists()

    def test_someone_who_will_follow_it_counts_too(self, ws, admin, person, calendar):
        calendar("DE", "BY")
        second = calendar("PL", is_default=False)
        WorkingHours.objects.create(
            workspace=ws, user=person(), starts_on=date(2027, 3, 1), minutes=[480] * 7, calendar=second
        )
        assert admin.delete(f"{URL}{second.id}/").status_code == 400

    def test_own_day_and_bring_back(self, admin, calendar):
        row = calendar()
        url = f"{URL}{row.id}/days/"
        response = admin.post(url, {"date": "2026-12-31", "name": "New Year's Eve", "is_half_day": True}, format="json")
        assert response.status_code == 201
        own = day_of(row, date(2026, 12, 31))
        assert (response.data["id"], own.is_half_day, own.is_from_country) == (str(own.id), True, False)
        response = admin.post(url, {"date": "2026-12-31", "name": "Closed"}, format="json")
        assert (response.status_code, response.data) == (409, {"error": "New Year's Eve is on that day already."})

        epiphany = day_of(row, date(2027, 1, 6))
        assert admin.delete(f"{url}{epiphany.id}/").status_code == 204
        epiphany.refresh_from_db()
        assert epiphany.is_removed
        assert admin.patch(f"{url}{epiphany.id}/", {"is_removed": False}, format="json").data["is_removed"] is False
        # Or by adding it again, with another name
        admin.delete(f"{url}{epiphany.id}/")
        response = admin.post(url, {"date": "2027-01-06", "name": "Epiphany"}, format="json")
        assert (response.status_code, response.data["id"], response.data["name"]) == (201, str(epiphany.id), "Epiphany")

        assert admin.delete(f"{url}{own.id}/").status_code == 204
        assert not Holiday.objects.filter(pk=own.id).exists()
        response = admin.patch(f"{url}{epiphany.id}/", {"is_half_day": True, "name": "Kings"}, format="json")
        assert (response.data["is_half_day"], response.data["name"]) == (True, "Kings")

    def test_a_change_this_year_reaches_the_years_that_are_filled(self, admin, calendar):
        """The next year is filled already when someone removes a day of this one."""
        row = calendar(years=(2026, 2027, 2028))
        url = f"{URL}{row.id}/days/"

        def marks(month, day):
            rows = Holiday.objects.filter(calendar=row, date__month=month, date__day=day).order_by("date")
            return [(one.is_removed, one.is_half_day) for one in rows]

        august = day_of(row, date(2026, 8, 15))
        admin.delete(f"{url}{august.id}/")
        assert marks(8, 15) == [(True, False)] * 3
        fill(row, 2029)
        assert marks(8, 15) == [(True, False)] * 4
        # Easter Monday is on another date each year
        admin.delete(f"{url}{day_of(row, date(2026, 4, 6)).id}/")
        assert day_of(row, date(2027, 3, 29)).is_removed and day_of(row, date(2028, 4, 17)).is_removed

        admin.patch(f"{url}{august.id}/", {"is_removed": False}, format="json")
        assert marks(8, 15) == [(False, False)] * 4
        admin.patch(f"{url}{august.id}/", {"is_half_day": True}, format="json")
        assert marks(8, 15) == [(False, True)] * 4
        # Brought back by adding it again
        admin.delete(f"{url}{august.id}/")
        admin.post(url, {"date": "2026-08-15", "name": "Feast"}, format="json")
        assert marks(8, 15) == [(False, False)] * 4
        assert day_of(row, date(2027, 8, 15)).name != "Feast"
        assert not Holiday.objects.filter(calendar=row, date__month=11, is_removed=True).exists()

    def test_a_change_next_year_leaves_this_year_alone(self, admin, calendar):
        row = calendar()
        url = f"{URL}{row.id}/days/"
        admin.delete(f"{url}{day_of(row, date(2027, 8, 15)).id}/")
        assert not day_of(row, date(2026, 8, 15)).is_removed
        # Another name for this year's day doesn't bring next year's back
        admin.patch(f"{url}{day_of(row, date(2026, 8, 15)).id}/", {"name": "Feast"}, format="json")
        assert day_of(row, date(2027, 8, 15)).is_removed

    def test_a_calendar_of_earlier_weeks_stays(self, ws, admin, person, calendar):
        """Marco followed it until November. Without it, his weeks back then would change."""
        germany, poland, marco = calendar("DE", "BY"), calendar("PL", is_default=False), person()
        for starts_on, followed in ((date(2026, 1, 1), poland), (date(2026, 12, 1), germany)):
            WorkingHours.objects.create(
                workspace=ws, user=marco, starts_on=starts_on, minutes=[480] * 7, calendar=followed
            )
        assert minutes_on(marco, ws, date(2026, 11, 11)) == 0
        response = admin.delete(f"{URL}{poland.id}/")
        text = "People followed this calendar before, and their earlier weeks still need its days. You can rename it."
        assert (response.status_code, response.data) == (400, {"error": text})
        assert minutes_on(marco, ws, date(2026, 11, 11)) == 0

    @pytest.mark.django_db(transaction=True)
    def test_two_admins_at_once(self, admin, person):
        """One default calendar, and one name for a day."""
        ada = client_for(person("Ada Boss", role=20))
        first, second = while_open(lambda: self.make(admin), lambda: self.make(ada))
        assert (first.data["is_default"], second.data["is_default"]) == (True, False)
        url, data = f"{URL}{first.data['id']}/days/", {"date": "2027-02-03", "name": "Closed"}
        first, second = while_open(
            lambda: admin.post(url, data, format="json"), lambda: ada.post(url, data, format="json")
        )
        assert first.status_code == 201
        assert (second.status_code, second.data) == (409, {"error": "Closed is on that day already."})

    @pytest.mark.django_db(transaction=True)
    def test_two_changes_to_a_day_at_once_both_stay(self, admin, person, calendar):
        row, ada = calendar(), client_for(person("Ada Boss", role=20))
        url = f"{URL}{row.id}/days/{day_of(row, date(2027, 1, 6)).id}/"
        while_open(lambda: admin.delete(url), lambda: ada.patch(url, {"name": "Kings"}, format="json"))
        day = day_of(row, date(2027, 1, 6))
        assert (day.is_removed, day.name) == (True, "Kings")

    def test_bad_days(self, admin, calendar):
        url = f"{URL}{calendar().id}/days/"
        for fields in ({"date": "x"}, {"date": None}, {"name": " "}, {"is_half_day": "maybe"}):
            data = {"date": "2027-02-03", "name": "Closed", **fields}
            assert admin.post(url, data, format="json").status_code == 400
        # Nobody would see it before its year comes
        response = admin.post(url, {"date": "2031-02-03", "name": "Closed"}, format="json")
        assert (response.status_code, response.data) == (400, {"error": "Pick a day in this year or the next."})

    def test_members_change_nothing(self, person, calendar):
        row, client = calendar(), client_for(person())
        day = f"{URL}{row.id}/days/{day_of(row, date(2027, 1, 6)).id}/"
        for method, url in (
            ("post", URL),
            ("get", f"{URL}countries/"),
            ("patch", f"{URL}{row.id}/"),
            ("delete", f"{URL}{row.id}/"),
            ("post", f"{URL}{row.id}/days/"),
            ("patch", day),
            ("delete", day),
        ):
            assert getattr(client, method)(url, {"name": "x"}, format="json").status_code == 403

    def test_two_workspaces_and_guest(self, admin, other_ws, person, calendar):
        mine, foreign = calendar(), calendar(workspace=other_ws)
        their_day = day_of(foreign, date(2027, 1, 6))
        for method, url in (
            ("patch", f"{URL}{foreign.id}/"),
            ("delete", f"{URL}{foreign.id}/"),
            ("post", f"{URL}{foreign.id}/days/"),
            ("patch", f"{URL}{foreign.id}/days/{their_day.id}/"),
            ("delete", f"{URL}{foreign.id}/days/{their_day.id}/"),
            # A day of another calendar through your own
            ("patch", f"{URL}{mine.id}/days/{their_day.id}/"),
            ("delete", f"{URL}{mine.id}/days/{their_day.id}/"),
        ):
            data = {"name": "x", "date": "2027-02-03"}
            assert getattr(admin, method)(url, data, format="json").status_code == 404, (method, url)
        assert HolidayCalendar.objects.get(pk=foreign.id).name == "PL"
        assert day_of(foreign, date(2027, 1, 6)).name == their_day.name
        assert [row["id"] for row in admin.get(URL).data["calendars"]] == [str(mine.id)]
        for user in (person(role=5), other_ws.owner):
            assert client_for(user).get(URL).status_code == 403
        assert client_for(other_ws.owner).get(f"{OTHER}/holiday-calendars/").data["calendars"][0]["id"] == str(
            foreign.id
        )
