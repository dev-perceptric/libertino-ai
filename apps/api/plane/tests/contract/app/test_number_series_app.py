# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Running numbers: no gaps, never the same number twice, also when many people save at once."""

import time
from datetime import date
from threading import Barrier, Lock, Thread

import pytest
from django.db import connection, transaction

from plane.db.models import NumberSeries, RecordActivity
from plane.tests.team import BASE, OTHER, client_for
from plane.utils import numbers
from plane.utils.numbers import change_series, next_number

pytestmark = [pytest.mark.contract, pytest.mark.django_db]

URL = f"{BASE}/number-series/"
TODAY = date(2026, 12, 22)


@pytest.fixture
def in_use(monkeypatch):
    """Invoices, credit notes and budgets count, and their modules are on."""
    for key in ("invoice", "credit_note", "budget"):
        monkeypatch.setitem(
            numbers.SERIES, key, numbers.SERIES[key].__class__(**{**vars(numbers.SERIES[key]), "in_use": True})
        )
    monkeypatch.setattr("plane.app.views.number_series.modules_on", lambda slug: {"billing", "budgets"})


def _set(admin, series="invoice", year=2026, **fields):
    return admin.patch(f"{URL}?year={year}", {"series": series, **fields}, format="json")


def _row(response, series="invoice"):
    return next(row for row in response.data["series"] if row["series"] == series)


@pytest.mark.django_db(transaction=True)
def test_a_hundred_at_once_get_a_hundred_numbers(ws):
    """No row yet, 40 threads, and every eleventh save fails after it took its number."""
    jobs, given, broken, lock, start = list(range(1, 111)), [], [], Lock(), Barrier(40)

    class SaveFailed(Exception):
        pass

    def work():
        try:
            start.wait(timeout=30)
            while True:
                with lock:
                    if not jobs:
                        return
                    job = jobs.pop()
                try:
                    with transaction.atomic():
                        number = next_number(ws, "invoice", TODAY)
                        time.sleep(0.005)
                        if job % 11 == 0:
                            raise SaveFailed
                    with lock:
                        given.append(number)
                except SaveFailed:
                    pass
        except Exception as error:
            broken.append(error)
        finally:
            connection.close()

    threads = [Thread(target=work) for _ in range(40)]
    for thread in threads:
        thread.start()
    for thread in threads:
        thread.join(timeout=60)
    assert broken == []
    assert sorted(given) == [f"INV-{number:04}" for number in range(1, 101)]
    assert NumberSeries.objects.get().next_number == 101


@pytest.mark.django_db(transaction=True)
def test_outside_a_transaction_raises(ws):
    with pytest.raises(RuntimeError):
        next_number(ws, "invoice", TODAY)
    assert not NumberSeries.objects.exists()


def test_unknown_series_raises(ws):
    with pytest.raises(KeyError):
        next_number(ws, "receipt", TODAY)


def test_every_series_starts_as_the_spec_says(ws):
    assert [next_number(ws, key, TODAY) for key in ("invoice", "credit_note", "proposal", "expense", "budget")] == [
        "INV-0001",
        "CN-2026-0001",
        "PRO-0001",
        "EXP-0001",
        "BUD-0001",
    ]


def test_a_rollback_leaves_no_gap(ws):
    assert next_number(ws, "invoice", TODAY) == "INV-0001"
    with pytest.raises(ValueError), transaction.atomic():
        next_number(ws, "invoice", TODAY)
        raise ValueError
    assert next_number(ws, "invoice", TODAY) == "INV-0002"


def test_more_than_four_digits(ws):
    NumberSeries.objects.create(workspace=ws, series="invoice", prefix="INV", next_number=9999)
    assert [next_number(ws, "invoice", TODAY) for _ in range(2)] == ["INV-9999", "INV-10000"]


def test_workspaces_count_on_their_own(ws, other_ws):
    assert [next_number(place, "invoice", TODAY) for place in (ws, ws, other_ws)] == [
        "INV-0001",
        "INV-0002",
        "INV-0001",
    ]


def test_yearly_restart_and_a_late_december_credit_note(ws):
    days = (date(2026, 12, 30), date(2027, 1, 2), date(2026, 12, 31), date(2027, 1, 3))
    assert [next_number(ws, "credit_note", day) for day in days] == [
        "CN-2026-0001",
        "CN-2027-0001",
        "CN-2026-0002",
        "CN-2027-0002",
    ]


def test_restart_turned_on_mid_year_uses_no_number_twice(ws, in_use):
    change_series(ws, "invoice", {"has_year": True}, by=ws.owner, year=2026)
    for _ in range(41):
        next_number(ws, "invoice", TODAY)
    change_series(ws, "invoice", {"restarts_yearly": True}, by=ws.owner, year=2026)
    assert [next_number(ws, "invoice", date(year, 5, 1)) for year in (2025, 2026, 2027)] == [
        "INV-2025-0042",
        "INV-2026-0043",
        "INV-2027-0001",
    ]


def test_restart_turned_off_and_on_again(ws):
    given = []

    def take():
        for year in (2026, 2027, 2028):
            given.extend(next_number(ws, "credit_note", date(year, 3, 1)) for _ in range(3))

    take()
    change_series(ws, "credit_note", {"restarts_yearly": False}, by=ws.owner, year=2027)
    take()
    # Some already carry 2028, so 2028 keeps the shared count
    change_series(ws, "credit_note", {"restarts_yearly": True}, by=ws.owner, year=2027)
    take()
    change_series(ws, "credit_note", {"restarts_yearly": False, "has_year": False}, by=ws.owner, year=2027)
    take()
    assert len(set(given)) == len(given) == 36


class TestSettings:
    def test_only_series_in_use_are_listed(self, admin, in_use, monkeypatch):
        response = admin.get(f"{URL}?year=2027")
        assert response.status_code == 200
        assert [row["series"] for row in response.data["series"]] == ["invoice", "credit_note", "expense", "budget"]
        row = dict(response.data["series"][1])
        assert row.pop("id") == str(NumberSeries.objects.get(series="credit_note").id)
        assert row == {
            "series": "credit_note",
            "prefix": "CN",
            "next_number": 1,
            "has_year": True,
            "restarts_yearly": True,
            "example": "CN-2027-0001",
        }
        monkeypatch.setattr("plane.app.views.number_series.modules_on", lambda slug: {"budgets"})
        assert [row["series"] for row in admin.get(URL).data["series"]] == ["expense", "budget"]
        assert _set(admin, next_number=5).status_code == 404
        # Not in use, unknown, or no name at all
        for series in ("proposal", "x", None, ["invoice"]):
            assert _set(admin, series, next_number=5).status_code == 404

    def test_nothing_is_listed_until_a_module_counts(self, admin):
        assert admin.get(URL).data == {"series": []}

    def test_next_number_only_goes_up(self, admin, in_use):
        response = _set(admin, next_number=42)
        assert (response.status_code, _row(response)["next_number"], _row(response)["example"]) == (200, 42, "INV-0042")
        response = _set(admin, next_number=41)
        assert (response.status_code, response.data) == (400, {"error": "The next number can only go up. It's 42 now."})
        assert _set(admin, next_number=42).status_code == 200
        response = _set(admin, next_number=1_000_000_000)
        assert (response.status_code, response.data) == (400, {"error": "That number is too long."})
        for value in ("abc", 0, -1, 1.5, None, True):
            assert _set(admin, next_number=value).status_code == 400
        assert NumberSeries.objects.get(series="invoice").next_number == 42

    def test_next_number_of_a_year_that_counts_alone(self, ws, admin, in_use):
        assert _row(_set(admin, "credit_note", year=2027, next_number=8), "credit_note")["example"] == "CN-2027-0008"
        assert _row(admin.get(f"{URL}?year=2026"), "credit_note")["example"] == "CN-2026-0001"
        assert next_number(ws, "credit_note", date(2027, 1, 1)) == "CN-2027-0008"
        assert _set(admin, "credit_note", year=2027, next_number=8).status_code == 400

    def test_restart_needs_the_year(self, admin, in_use):
        text = "Add the year to the number first. Otherwise two invoices could share a number."
        response = _set(admin, restarts_yearly=True)
        assert (response.status_code, response.data) == (400, {"error": text})
        assert _set(admin, restarts_yearly=True, has_year=True).status_code == 200
        assert _set(admin, has_year=False).status_code == 400
        assert _row(admin.get(URL))["restarts_yearly"] is True

    def test_prefix(self, admin, in_use):
        assert _row(_set(admin, prefix=" re "))["prefix"] == "RE"
        for prefix in ("", "RE-1", "ABCDEFGHI", "Ä", None):
            response = _set(admin, prefix=prefix)
            assert (response.status_code, response.data) == (400, {"error": "Use up to 8 letters and digits."})
        assert _set(admin, prefix="RE").status_code == 200

    def test_two_series_cannot_share_a_prefix(self, ws, admin, in_use):
        text = "Credit notes already use CN. Pick other letters."
        for prefix in ("CN", "cn"):
            response = _set(admin, prefix=prefix)
            assert (response.status_code, response.data) == (400, {"error": text})
        # Proposals have no row yet, and will start with these letters
        assert _set(admin, prefix="PRO").data == {"error": "Proposals already use PRO. Pick other letters."}

    def test_letters_with_numbers_stay_with_their_series(self, ws, admin, in_use):
        """Otherwise the budgets would hand out INV-0001 a second time."""
        with transaction.atomic():
            given = next_number(ws, "invoice", TODAY)
        assert (given, _set(admin, prefix="FAC").status_code) == ("INV-0001", 200)
        response = _set(admin, "budget", prefix="INV")
        text = "Invoices already have numbers with INV. Pick other letters."
        assert (response.status_code, response.data) == (400, {"error": text})
        # FAC never had a number, so once it's free anyone can have it, and invoices can go back
        assert _set(admin, prefix="INV").status_code == 200
        assert _set(admin, "budget", prefix="FAC").status_code == 200
        with transaction.atomic():
            assert next_number(ws, "invoice", TODAY) == "INV-0002"

    def test_a_change_is_in_the_history(self, ws, admin, in_use, person, events):
        [row] = [row for row in admin.get(URL).data["series"] if row["series"] == "invoice"]
        assert events(lambda: _set(admin, next_number=100, prefix="RE")) == []
        url = f"{BASE}/activity/number_series/{row['id']}/"
        rows = admin.get(url).data["results"]
        assert [(entry["field"], entry["old"], entry["new"]) for entry in rows] == [
            ("prefix", "INV", "RE"),
            ("next_number", 1, 100),
        ]
        assert client_for(person()).get(url).status_code == 404
        # Saving the same again is no change
        _set(admin, next_number=100, prefix="RE")
        assert RecordActivity.objects.count() == 2

    def test_member_guest_and_other_workspace_are_refused(self, ws, other_ws, person, in_use):
        for client in (client_for(person()), client_for(person(role=5)), client_for(other_ws.owner)):
            assert client.get(URL).status_code == 403
            assert _set(client, next_number=50).status_code == 403
        assert (
            client_for(other_ws.owner)
            .patch(f"{OTHER}/number-series/", {"series": "invoice", "next_number": 50}, format="json")
            .status_code
            == 200
        )
        assert not NumberSeries.objects.filter(workspace=ws).exists()

    @pytest.mark.parametrize("year", ["x", "0", "99999"])
    def test_a_year_that_is_none_is_400(self, admin, in_use, year):
        assert admin.get(f"{URL}?year={year}").status_code == 400
