# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Someone without access to money goes through every page of the money reports. No answer holds an amount."""

import io
from datetime import date
from urllib.parse import urlencode

import pytest
from openpyxl import load_workbook

from plane.db.models import ClientCompany, Report, Service
from plane.tests.contract.app.reporting.conftest import DAYS, publish
from plane.tests.contract.app.reporting.test_money_charts import DECEMBER

pytestmark = [pytest.mark.contract, pytest.mark.django_db]

# Six hours at this price make 740.70, and nothing else in the workspace looks like these
RATE, PRICE, EARNED = "151.37", "123.45", "740.7"
TOTAL, SUBTOTAL = "4567.89", "3775.12"
SECRETS = (RATE, PRICE, EARNED, TOTAL, SUBTOTAL, "4,567", "3,775")
MEASURES = ("worth", "earned", "invoiced", "to_invoice", "unpaid", "overdue")
WORK = ("busy", "billed", "free", "missing", "late", "waiting", "longer")
AMOUNTS = {
    "hours": ["client", "minutes", "worth"],
    "clients": ["client", "minutes", "earned", "invoiced", "to_invoice", "unpaid"],
    "projects": ["project", "minutes", "earned", "to_invoice"],
}


@pytest.fixture
def secret(ws, admin, web, bakery, log, make_invoice):
    ClientCompany.objects.filter(pk=bakery.pk).update(hourly_rate=RATE)
    budget = admin.make_budget(
        [{"name": "Design", "quantity": "40", "price": PRICE}],
        **{"project_id": str(web.id), "client_id": str(bakery.id), "client_sees": "money"},
    )
    line = Service.objects.get(budget=budget["id"])
    log(admin, line, 6, date(2026, 12, 10))
    make_invoice(bakery, "INV-0001", "2026-12-05", total=TOTAL, subtotal=SUBTOTAL, due_date=date(2026, 12, 19))
    return line


@pytest.fixture(params=["none", "own"])
def omar(person, web, secret, request):
    """On the project. The budget isn't theirs, so ``own`` shows them nothing here either."""
    return person(request.param, projects=[web])


def _clean(answer, page):
    found = answer.content.decode("utf-8", "replace")
    if "spreadsheet" in answer["Content-Type"]:
        found = str([[cell.value for cell in row] for row in load_workbook(io.BytesIO(answer.content)).active])
    for text in SECRETS:
        assert text not in found, (page, text)


def test_the_amounts_are_there_for_an_admin(admin, secret):
    """Or the tests below would find nothing in an empty answer."""
    found = "".join(admin.call("get", f"dashboards/chart/?measure={m}&split=client").content.decode() for m in MEASURES)
    assert "4567.89" in found and "3775.12" in found and EARNED in found
    _, ready, owes = (admin.call("get", f"reports/questions/{key}/") for key in ("budgets", "ready", "owes"))
    assert EARNED in ready.content.decode() and TOTAL in owes.content.decode()


def test_the_pages(admin, omar, secret, web):
    item, user = f"project={web.id}&user={omar.user.id}", omar.user.id
    pages = [
        *("left-to-plan/", f"left-to-plan/projects/?ids={web.id}", f"left-to-plan/lines/?{item}"),
        *(f"plan/?first=2026-12-01&last=2026-12-31&user={user}", "my-plan/", "bookings/", "reports/sources/"),
        *(
            "reports/questions/",
            "dashboards/",
            "dashboards/chart/?measure=busy",
            "dashboards/chart/?measure=hours_left",
        ),
        *("reports/questions/budgets/", "dashboards/chart/?measure=attention"),
        *(f"reports/questions/{key}/?{urlencode(DECEMBER)}" for key in WORK),
    ]
    seen = 0
    for page in pages:
        answer = omar.call("get", page)
        assert answer.status_code < 500, page
        seen += answer.status_code == 200
        _clean(answer, page)
    assert seen > 12


def test_the_numbers_themselves(omar, secret):
    for measure in MEASURES:
        answer = omar.call("get", f"dashboards/chart/?measure={measure}&split=client")
        if answer.status_code == 200:
            # Their own budgets, which there are none of
            assert not answer.data["total"] and not any(row["value"] for row in answer.data["rows"]), measure
        _clean(answer, measure)
        body = {"measure": measure, "split": "client", "key": str(secret.budget.client_id), "currency": "USD"}
        _clean(omar.call("post", "dashboards/chart/records/", {**body, "today": omar.today}), measure)
    for key in ("ready", "owes", "budgets"):
        for page in (f"reports/questions/{key}/", f"reports/questions/{key}/records/?column=amount&currency=USD"):
            _clean(omar.call("get", page), page)
        _clean(omar.call("post", f"reports/questions/{key}/csv/", {"today": omar.today}), key)


@pytest.mark.parametrize("source", AMOUNTS)
def test_reports(ws, admin, omar, secret, source, live):
    definition = {"source": source, "period": {"key": "this_month"}, "columns": AMOUNTS[source]}
    report = Report.objects.create(
        **{"workspace": ws, "owner": admin.user, "name": "Money", "sharing": "team", "date": "date"},
        **{**definition, "sort": {"column": AMOUNTS[source][-1], "descending": True}},
    )
    body = {"today": omar.today, "report_id": str(report.id)}
    assert any(text in admin.call("post", "reports/run/", body).content.decode() for text in (EARNED, TOTAL))
    for path, more in (
        *(("reports/run/", {}), ("reports/run/", {"page": {"compare": "previous"}})),
        *((f"reports/{report.id}/export/", {"format": format}) for format in ("csv", "xlsx", "pdf")),
    ):
        answer = omar.call("post", path, {**body, **more})
        assert answer.status_code == 200, (path, more)
        _clean(answer, path)
    assert "money" not in str(live.bodies()[-1]["data"]["columns"])
    for column in AMOUNTS[source][2:]:
        refused = omar.call("post", "reports/records/", {**body, "keys": [], "column": column})
        assert refused.status_code == 403, column
    _clean(omar.call("get", f"reports/{report.id}/"), "the report")
    _clean(omar.call("get", f"activity/report/{report.id}/"), "its history")


def test_client_reports(admin, omar, bakery, make_report, on_its_way):
    draft = make_report()
    assert EARNED in str(draft) or TOTAL in str(draft)
    publish(admin, draft)
    for page in ("client-reports/", f"client-reports/{draft['id']}/", f"client-reports/{draft['id']}/pdf/"):
        answer = omar.call("get", page)
        assert answer.status_code in (200, 403, 404), page
        _clean(answer, page)
    _clean(omar.call("post", "client-reports/", {"client_id": str(bakery.id), **DAYS}), "a new one")
    _clean(omar.call("get", f"activity/client_report/{draft['id']}/"), "its history")
    _clean(omar.call("get", f"clients/{bakery.id}/report-settings/"), "its settings")
