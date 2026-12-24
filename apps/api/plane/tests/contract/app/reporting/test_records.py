# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""What's stored for client reports and dashboards, and what the database refuses."""

import importlib
from datetime import date

import pytest
from django.apps import apps
from django.db import IntegrityError, transaction
from django.utils import timezone

from plane.db.models import (
    Booking,
    Budget,
    ClientContact,
    ClientReport,
    ClientReportSettings,
    Dashboard,
    ReportingSettings,
    Service,
)
from plane.utils.person_data import person_of
from plane.utils.registry import PERSON_DATA, load

pytestmark = [pytest.mark.contract, pytest.mark.django_db]

DECEMBER = {"first_day": date(2026, 12, 1), "last_day": date(2026, 12, 31)}


def make(client, **fields):
    values = {"workspace": client.workspace, "client": client, **DECEMBER, **fields}
    return ClientReport.objects.create(**values)


def refused(client, **fields):
    with pytest.raises(IntegrityError), transaction.atomic():
        make(client, **fields)


def test_published_needs_its_copies(bakery):
    copies = {"content": {"parts": []}, "plain_content": {"parts": []}, "published_at": timezone.now()}
    make(bakery, state="published", **copies)
    for missing in copies:
        refused(bakery, state="published", **{**copies, missing: None})


def test_first_day_after_last_day(bakery):
    refused(bakery, first_day=date(2027, 1, 1))


def test_one_row_of_settings(ws, bakery):
    ReportingSettings.objects.create(workspace=ws)
    ClientReportSettings.objects.create(client=bakery, workspace=ws)
    for model, fields in ((ReportingSettings, {}), (ClientReportSettings, {"client": bakery})):
        with pytest.raises(IntegrityError), transaction.atomic():
            model.objects.create(workspace=ws, **fields)


def test_deleting_a_line_keeps_its_bookings(ws, admin, web, bakery):
    budget = admin.make_budget([{"name": "Design", "quantity": "40"}], project_id=str(web.id))
    line = Service.objects.get(budget=budget["id"])
    days = {"first_day": date(2027, 1, 4), "last_day": date(2027, 1, 8)}
    booking = Booking.objects.create(workspace=ws, project=web, user=ws.owner, service=line, **days)
    line.delete()
    booking.refresh_from_db()
    assert booking.service_id == line.id
    Service.all_objects.get(pk=line.pk).delete(soft=False)
    booking.refresh_from_db()
    assert booking.service_id is None


def test_the_old_ready_made_dashboard_is_the_agency_one(ws):
    ready_made = Dashboard.objects.create(workspace=ws, charts=[])
    named = Dashboard.objects.create(workspace=ws, charts=[], name="Mine")
    owned = Dashboard.objects.create(workspace=ws, charts=[], owner=ws.owner)
    migration = importlib.import_module("plane.db.migrations.0162_reports_money_ready_made")
    migration.name_ready_made(apps, None)
    found = dict(Dashboard.objects.values_list("id", "ready_made"))
    assert found == {ready_made.id: "agency", named.id: "", owned.id: ""}


def test_readable_by(ws, web, bakery, person, stranger):
    owner, everything, none = person(money="own"), person(money="all"), person()
    guest = person(money="all", role=5)
    fields = {"workspace": ws, "client": bakery, "currency": "USD"}
    own = Budget.objects.create(**fields, number="1", name="Website", owner=owner.user)
    other = Budget.objects.create(**fields, number="2", name="Shop", owner=ws.owner)
    whole = make(bakery, is_whole_client=True)
    theirs = make(bakery, budget_ids=[str(own.id)])
    both = make(bakery, budget_ids=[str(own.id), str(other.id)])
    # An empty list never means everything
    nothing = make(bakery, budget_ids=[])

    def seen(reader):
        return set(ClientReport.readable_by(reader.user, "northside"))

    assert seen(Admin(ws.owner)) == {whole, theirs, both, nothing}
    assert seen(owner) == {theirs}
    assert (seen(everything), seen(none), seen(guest), seen(stranger)) == (set(), set(), set(), set())
    own.owner = everything.user
    own.save()
    assert (seen(owner), seen(everything)) == (set(), {theirs})


class Admin:
    def __init__(self, user):
        self.user = user


def test_erasing_a_person(bakery, contact):
    contact(bakery)
    cleo = ClientContact.objects.get(company=bakery)
    report = make(bakery, emailed=[str(cleo.id), "someone-else"])
    parts = [part() for part in load(PERSON_DATA)]
    [found] = [row for part in parts if part.key == "client_report" for row in part.collect(person_of(cleo))]
    assert (found["client"], found["first_day"]) == ("Bakery", DECEMBER["first_day"])
    for part in parts:
        part.erase(person_of(cleo)) if part.key == "client_report" else None
    report.refresh_from_db()
    assert report.emailed == ["someone-else"]


def test_a_webhook_gets_no_text_and_no_numbers(bakery):
    report = make(bakery, text="Between us", content={"parts": ["4840.00"]})
    assert set(report.webhook_data()) == {"id", "client_id", "first_day", "last_day", "version", "state"}
