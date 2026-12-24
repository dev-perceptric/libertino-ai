from datetime import date
from decimal import Decimal

import pytest
from django.utils import timezone

from plane.bgtasks.client_report_task import make_monthly_drafts
from plane.db.models import Booking, Budget, ClientReport, Issue, Service, State, WorkspaceMember
from plane.tests.contract.app.reporting.conftest import HOUR, publish
from plane.utils.modules import turn_off, turn_on

pytestmark = [pytest.mark.contract, pytest.mark.django_db]


@pytest.fixture
def ana(person, web):
    return person(name="Ana", projects=[web])


def change(reader, booking, **fields):
    booking.refresh_from_db()
    return reader.call("patch", f"bookings/{booking.id}/", {"version": str(booking.stamp), **fields})


def lines(reader, project, **asked):
    query = "&".join(f"{k}={v}" for k, v in {"project": project.id, **asked}.items())
    return reader.ok("get", f"left-to-plan/lines/?{query}")


@pytest.fixture
def plan(clock, admin, web, bakery):
    clock("2026-12-15T10:00")
    made = admin.make_budget([{"name": "Design", "quantity": "40", "price": "100"}], project_id=str(web.id))
    return Service.objects.get(budget=made["id"])


@pytest.fixture
def booking(ws, web, ana, plan):
    row = Booking(workspace=ws, project=web, user=ana.user, service=plan, first_day=date(2026, 12, 16),
                  last_day=date(2026, 12, 18), divide="per_day", minutes=240)
    row.save(created_by_id=ws.owner.id)
    return row


def test_move_project_dialog_says_line(admin, booking, make_project, make_client, ana, ws):
    shop = make_project("SHOP")
    sea = make_client("Sea", shop)
    made = admin.make_budget([{"name": "Shop", "quantity": "10", "price": "100"}], project_id=str(shop.id),
                             client_id=str(sea.id), name="Shop")
    picked = lines(admin, shop, booking=booking.id, first="2026-12-16", last="2026-12-18")["picked_id"]
    response = change(admin, booking, project_id=str(shop.id), add_people=True)
    print("MOVE picked", picked, "saved", response.status_code, response.data["bookings"][0]["service_id"])
    assert picked == response.data["bookings"][0]["service_id"]


def test_other_clients_item(admin, booking, web, make_client, make_item):
    lumen = make_client("Lumen", web)
    admin.make_budget([{"name": "Logo", "quantity": "5", "price": "80"}], client_id=str(lumen.id), name="Brand")
    item = make_item(web, lumen)
    picked = lines(admin, web, issue=item.id, booking=booking.id)["picked_id"]
    response = change(admin, booking, issue_id=str(item.id))
    print("ITEM picked", picked, response.status_code, response.data)
    assert picked and response.status_code == 200


def test_client_level_line_same_line(admin, ws, web, bakery, make_project, ana, clock):
    clock("2026-12-15T10:00")
    from plane.db.models import ClientCompanyProject
    shop = make_project("SHOP")
    ClientCompanyProject.objects.create(company=bakery, project=shop)
    made = admin.make_budget([{"name": "Care", "quantity": "40", "price": "100"},
                              {"name": "Other", "quantity": "40", "price": "100"}], client_id=str(bakery.id),
                             project_id=None)
    line = Service.objects.get(budget=made["id"], name="Care")
    row = Booking(workspace=ws, project=web, user=ana.user, service=line, first_day=date(2026, 12, 16),
                  last_day=date(2026, 12, 18), divide="per_day", minutes=240)
    row.save(created_by_id=ws.owner.id)
    assert str(line.id) in {r["id"] for r in lines(admin, shop)["lines"]}
    response = change(admin, row, project_id=str(shop.id), service_id=str(line.id), add_people=True)
    print("SAME", response.status_code, response.data["bookings"][0]["service_id"], line.id)
    assert response.data["bookings"][0]["service_id"] == str(line.id)


def test_line_for_all_keeps_items(admin, web, ana, plan, make_item, bakery):
    days = {"first_day": "2026-12-16", "last_day": "2026-12-18"}
    a, b = make_item(web, bakery), make_item(web, bakery)
    made = admin.call("post", "bookings/", {"project_id": str(web.id), "user_ids": [str(ana.user.id)], **days,
        "divide": "full", "issue_id": str(a.id), "service_id": None,
        "repeat": {"every": "week", "until": "2027-01-10"}}).data["bookings"]
    first, second = (Booking.objects.get(pk=row["id"]) for row in made[:2])
    assert change(admin, second, issue_id=str(b.id)).status_code == 200
    first.refresh_from_db(); second.refresh_from_db()
    print("SERIES", first.series, second.series, second.issue_id == b.id)
    assert change(admin, first, service_id=str(plan.id), scope="all").status_code == 200
    second.refresh_from_db()
    print("ITEM OF SECOND", second.issue_id == b.id, second.service_id == plan.id)
    assert second.issue_id == b.id


def test_billing_later(ws, admin):
    turn_off(ws, "billing")
    admin.ok("get", "dashboards/")
    turn_on(ws, "billing")
    [_, money] = admin.ok("get", "dashboards/")
    print("CHARTS", [c["measure"] for c in money["charts"]])
    assert "overdue" in [c["measure"] for c in money["charts"]]


def test_lead_report_blocks_draft(admin, person, web, bakery, december, clock, make_report):
    omar = person("own", projects=[web])
    Budget.objects.filter(pk=december.budget["id"]).update(owner=omar.user)
    admin.ok("patch", f"clients/{bakery.id}/report-settings/",
             {"makes_drafts": True, "person_id": str(admin.user.id)})
    report = make_report(omar)
    assert report["is_whole_client"] is False
    clock("2027-01-04T09:20")
    made = make_monthly_drafts(timezone.now())
    print("DRAFTS", made, list(ClientReport.objects.values_list("is_whole_client", "owner__first_name")))
    assert made == 1


def test_late_correction(admin, december, bakery, web, share, make_report, clock, on_its_way):
    report = make_report()
    assert publish(admin, report).status_code == 200
    clock("2027-03-10T12:00")
    share(bakery, web, "Made in March", "started")
    new = admin.ok("post", f"client-reports/{report['id']}/correct/")
    parts = {p["key"]: p for p in new["content"]["parts"]}
    print("COMING", parts.get("coming"))
    assert "Made in March" not in [i["name"] for i in parts["coming"]["items"]]


def test_done_between(admin, december, bakery, web, share, make_report, clock):
    """Finished in the days between the end of the month and writing the report."""
    clock("2027-01-05T12:00")
    share(bakery, web, "Finished on the 3rd", "completed", "2027-01-03T10:00:00Z", target_date=date(2026, 12, 30))
    report = make_report()
    names = [i["name"] for p in report["content"]["parts"] for i in p.get("items", [])]
    print("NAMES", names)
