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
from plane.tests.contract.app.budget.conftest import costs  # noqa: F401
from plane.tests.contract.app.reporting.conftest import DAYS, publish
from plane.tests.contract.app.reporting.test_money_charts import DECEMBER

pytestmark = [pytest.mark.contract, pytest.mark.django_db]

# Six hours at this price make 740.70, and nothing else in the workspace looks like these
RATE, PRICE, EARNED = "151.37", "123.45", "740.7"
TOTAL, SUBTOTAL = "4567.89", "3775.12"
# An hour costs this, so six of them this much, which leaves the last one
HOUR_COST, COST, PROFIT = "61.73", "370.38", "370.32"
SECRETS = (RATE, PRICE, EARNED, TOTAL, SUBTOTAL, "4,567", "3,775", HOUR_COST, COST, PROFIT)
RESULTS = ("cost", "profit", "margin", "price_per_hour")
MEASURES = ("worth", "earned", "invoiced", "to_invoice", "unpaid", "overdue", *RESULTS, "earned_and_cost")
MONEY_QUESTIONS = ("ready", "owes", "budgets", "profit", "client_profit")
WORK = ("longer", "client_hours", "client_work", "workload", "billed", "missing", "own_time")
AMOUNTS = {
    "hours": ["client", "minutes", "worth"],
    "clients": ["client", "minutes", *RESULTS, "earned", "invoiced", "to_invoice", "unpaid"],
    "projects": ["project", "minutes", *RESULTS, "earned", "to_invoice"],
}


@pytest.fixture
def secret(ws, admin, web, bakery, log, make_invoice, costs):  # noqa: F811
    costs(admin, HOUR_COST)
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
    assert all(text in found for text in (TOTAL, SUBTOTAL, EARNED, COST, PROFIT, PRICE))
    # The cost of an hour isn't in any answer, whoever asks
    assert HOUR_COST not in found
    _, ready, owes = (admin.call("get", f"reports/questions/{key}/") for key in ("budgets", "ready", "owes"))
    assert EARNED in ready.content.decode() and TOTAL in owes.content.decode()


def test_the_pages(omar, secret, web, bakery):
    item = f"project={web.id}&user={omar.user.id}"
    asked = urlencode({**DECEMBER, "client": bakery.id})
    chart = "dashboards/chart/?measure="
    pages = [
        *("left-to-plan/", f"left-to-plan/projects/?ids={web.id}", f"left-to-plan/lines/?{item}"),
        *("plan/?first=2026-12-07&days=28", "my-plan/?first=2026-12-07", "reports/sources/"),
        *("reports/questions/", "reports/questions/budgets/", "dashboards/", f"{chart}hours_left", f"{chart}busy"),
        *(f"{chart}attention&split=budget", *(f"reports/questions/{key}/?{asked}" for key in WORK)),
    ]
    for page in pages:
        answer = omar.call("get", page)
        assert answer.status_code == 200, (page, answer.data)
        _clean(answer, page)


def test_the_numbers_themselves(omar, secret):
    for measure in MEASURES:
        answer = omar.call("get", f"dashboards/chart/?measure={measure}&split=client")
        if answer.status_code == 200:
            # Their own budgets, which there are none of
            assert not answer.data["total"] and not any(row["value"] for row in answer.data["rows"]), measure
        _clean(answer, measure)
        body = {"measure": measure, "split": "client", "key": str(secret.budget.client_id), "currency": "USD"}
        _clean(omar.call("post", "dashboards/chart/records/", {**body, "today": omar.today}), measure)
    for key in MONEY_QUESTIONS:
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
