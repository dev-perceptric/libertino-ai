from datetime import date, timedelta

import pytest
from django.utils import timezone

from plane.db.models import Booking, Budget, Service, TimeEntry
from plane.tests.contract.app.reporting.conftest import HOUR, publish
from plane.tests.contract.app.reporting.test_zz_review_spec import ana, booking, change, lines, plan  # noqa: F401

pytestmark = [pytest.mark.contract, pytest.mark.django_db]


def names(report):
    return {p["key"]: [i.get("name") for i in p.get("items", [])] for p in report["content"]["parts"]}


def test_item_same_client_two_lines(admin, web, bakery, booking, make_item, plan):  # noqa: F811
    """The dialog shows picked_id; what's saved?"""
    admin.make_budget([{"name": "Building", "quantity": "4", "price": "100"}], project_id=str(web.id), name="B2")
    item = make_item(web, bakery)
    shown = lines(admin, web, issue=item.id, booking=booking.id)["picked_id"]
    response = change(admin, booking, issue_id=str(item.id))
    print("SHOWN", shown, "SAVED", response.data["bookings"][0]["service_id"])
    assert shown == response.data["bookings"][0]["service_id"]


def test_closed_line_new_item_other(admin, web, bakery, booking, make_item, make_client, plan):  # noqa: F811
    Service.objects.filter(pk=plan.pk).update(deleted_at=timezone.now())
    row = admin.ok("get", "plan/?first=2026-12-14&last=2026-12-20") if False else None
    item = make_item(web, make_client("Lumen", web))
    response = change(admin, booking, issue_id=str(item.id))
    print("DELETEDLINE", response.status_code, response.data if response.status_code != 200 else "ok")
    item2 = make_item(web, bakery)
    response = change(admin, booking, issue_id=str(item2.id))
    print("DELETEDLINE SAME CLIENT", response.status_code)


def test_done_between(admin, december, bakery, web, share, make_report, clock):
    clock("2027-01-05T12:00")
    share(bakery, web, "Finished on the 3rd", "completed", "2027-01-03T10:00:00Z", target_date=date(2026, 12, 30))
    found = names(make_report())
    print("BETWEEN", found)


def test_correct_hours(admin, december, log, make_report, clock, on_its_way):
    report = make_report()
    assert publish(admin, report).status_code == 200
    hours = [p for p in report["content"]["parts"] if p["key"] == "hours"]
    line = Service.objects.filter(budget=december.budget["id"]).first()
    clock("2027-03-10T12:00")
    log(admin, line, 7, date(2027, 3, 5))
    new = admin.ok("post", f"client-reports/{report['id']}/correct/")
    now = [p for p in new["content"]["parts"] if p["key"] == "hours"]
    print("HOURS BEFORE", hours)
    print("HOURS AFTER ", now)


def test_more_than_100(admin, december, bakery, web, share, make_report):
    for n in range(103):
        share(bakery, web, f"Item {n}", "completed", "2026-12-10T10:00:00Z")
    report = make_report()
    [done] = [p for p in report["content"]["parts"] if p["key"] == "done"]
    print("DONE", len(done["items"]), done.get("more"))


def test_done_item_reopened(admin, december):
    pass
