# Throwaway probes of a reviewer. Not committed.
from datetime import date

import pytest

from plane.db.models import Budget, BudgetPeriod, ClientWorkItem, Expense, WorkItemService
from plane.tests.contract.app.budget.conftest import HOUR

pytestmark = [pytest.mark.contract, pytest.mark.django_db]
COST = {"name": "Photos", "billing": "cost"}
DESIGN = {"name": "Design", "quantity": "40", "price": "100"}


def add(who, budget=None, **f):
    data = {"date": "2026-12-10", "text": "Shoot", "payer": "client", "amount": "100", **f}
    if budget:
        data["budget_id"] = budget["id"]
    return who.ok("post", "expenses/", data)


@pytest.fixture
def care(admin, web, bakery, clock):
    clock("2026-07-10 12:00:00")
    return admin.make_retainer([DESIGN, COST], project_id=str(web.id), starts_on="2026-06-01")


def total(admin, care):
    return admin.ok("get", f"budgets/{care['id']}/profit/?period=all")["total"]


def test_pause_with_expense(admin, care):
    add(admin, care, date="2026-07-05", amount="500")
    before = total(admin, care)
    answer = admin.call("patch", f"budgets/{care['id']}/", {"paused_from": "2026-07-01"})
    after = total(admin, care)
    print("PAUSE", answer.status_code, before, after, Expense.objects.values("budget_id", "billable_amount"))
    assert before["expense_cost"] == after["expense_cost"]


def test_stop_with_expense(admin, care):
    add(admin, care, date="2026-07-05", amount="500")
    before = total(admin, care)
    answer = admin.call("patch", f"budgets/{care['id']}/", {"ends_on": "2026-06-30"})
    after = total(admin, care)
    print("STOP", answer.status_code, before, after)
    assert before["expense_cost"] == after["expense_cost"]


def test_start_later_with_expense(admin, care):
    add(admin, care, date="2026-06-05", amount="500")
    before = total(admin, care)
    answer = admin.call("patch", f"budgets/{care['id']}/", {"starts_on": "2026-07-01"})
    after = total(admin, care)
    print("START", answer.status_code, before, after)
    assert before["expense_cost"] == after["expense_cost"]


def test_close_line_with_later_expense(admin, care):
    admin.ok("post", f"budgets/{care['id']}/periods/", {})
    e = add(admin, care, date="2026-08-05", amount="500")
    line = next(x for x in admin.budget(care)["lines"] if x["name"] == "Photos")
    before = total(admin, care)
    answer = admin.call("patch", f"budgets/{care['id']}/lines/{line['id']}/", {"is_closed": True, "version": line["version"]})
    after = total(admin, care)
    print("CLOSE LINE", answer.status_code, e["line"], before, after)
    assert before["expense_cost"] == after["expense_cost"]


def test_delete_budget_with_invoiced_expense(admin, web, bakery, invoices):
    b = admin.make_budget([COST], project_id=str(web.id))
    e = add(admin, b)
    invoices.on_expenses[e["id"]] = "100"
    answer = admin.call("delete", f"budgets/{b['id']}/")
    print("DELETE", answer.status_code, Expense.objects.values("budget_id", "billable_amount"))
    assert answer.status_code == 400


def test_client_changes_with_invoiced_expense(admin, web, bakery, make_client, invoices):
    b = admin.make_budget([COST], client_id=str(bakery.id))
    other = make_client("Other", web)
    e = add(admin, b)
    invoices.on_expenses[e["id"]] = "100"
    answer = admin.call("patch", f"budgets/{b['id']}/", {"client_id": str(other.id)})
    print("CLIENT", answer.status_code)
    assert answer.status_code == 400


def test_markup_through_the_back_door(admin, person, web, bakery):
    b = admin.make_budget([COST], project_id=str(web.id))
    own = person(money="own", projects=[web])
    e = add(own, markup="500")
    direct = own.call("post", "expenses/", {"date": "2026-12-10", "text": "x", "payer": "client", "amount": "100", "markup": "500", "budget_id": b["id"]})
    answer = own.call("patch", f"expenses/{e['id']}/", {"budget_id": b["id"]})
    print("MARKUP", direct.status_code, answer.status_code, Expense.objects.get(pk=e["id"]).billable_amount)
    assert Expense.objects.get(pk=e["id"]).billable_amount == 100


def test_line_is_lost_when_form_sends_none(admin, person, web, bakery, make_project):
    b = admin.make_budget([COST], project_id=str(web.id))
    omar = person(projects=[])
    e = add(omar)
    admin.ok("post", "expenses/place/", {"expense_ids": [e["id"]], "budget_id": b["id"]})
    seen = omar.ok("get", f"expenses/{e['id']}/")
    print("FORM", seen["budget"], seen["line"], seen["can_edit"], omar.call("get", f"budgets/{b['id']}/").status_code)
    answer = omar.ok("patch", f"expenses/{e['id']}/", {"budget_id": b["id"], "service_id": None, "date": "2026-12-10", "text": "New words", "vendor": "", "payer": "client", "amount": "100", "tax": "0", "currency": "USD"})
    print(answer["line"], admin.budget(b)["off_lines"])


def test_move_item_to_other_client(admin, make_project, make_client, make_item, web, bakery):
    shop = make_project("SHP")
    make_client("Shop", shop)
    b = admin.make_budget([DESIGN], client_id=str(bakery.id))
    item = make_item(web)
    row = WorkItemService.objects.create(issue=item, project=web, service_id=b["lines"][0]["id"], planned_minutes=60)
    item.project = shop
    from plane.utils.work_item_moves import leave_lines
    leave_lines([item.id], shop.id)
    row.refresh_from_db()
    print("MOVED", row.service_id)


def test_profit_worked_example(admin, web, bakery, costs, worked, spent):
    costs(admin, 45)
    b = admin.make_budget([DESIGN, {"name": "Building", "billing": "fixed", "price": "6000", "planned_minutes": 60 * HOUR}], project_id=str(web.id))
    worked(b["lines"][0]["id"], 10, admin)
    worked(b["lines"][1]["id"], 30, admin)
    print("EXAMPLE", admin.ok("get", f"budgets/{b['id']}/profit/"))


def test_labels_with_removed_one(admin, ws, web, bakery, make_item):
    from django.utils import timezone
    from plane.db.models import IssueLabel, Label, IssueAssignee
    item = make_item(web)
    labels = [Label.objects.create(name=n, workspace=ws, project=web) for n in "ab"]
    rows = [IssueLabel.objects.create(issue=item, label=l, workspace=ws, project=web) for l in labels]
    IssueLabel.all_objects.filter(pk=rows[1].pk).update(deleted_at=timezone.now())
    admin.ok("put", f"projects/{web.id}/issues/{item.id}/hours/", {"planned_minutes": 60})
    r = admin.ok("get", f"projects/{web.id}/issues/?with_hours=true&group_by=labels__id&order_by=-created_at&per_page=50&cursor=50:0:0")
    print("LABELS", r["hours"], [str(l.id) for l in labels], {k: len(v["results"]) for k, v in r["results"].items()})


def test_reopen_and_expense_only_month(admin, care, clock):
    """Finish on an earlier day, with an expense dated tomorrow."""
    add(admin, care, date="2026-07-09", amount="50")
    before = total(admin, care)
    admin.ok("post", f"budgets/{care['id']}/finish/", {"on": "2026-07-09"})
    print("FIN", before, total(admin, care))


def test_retainer_pause_in_ui_after_expense_edit(admin, care):
    e = add(admin, care, date="2026-07-05", amount="500")
    admin.call("patch", f"budgets/{care['id']}/", {"paused_from": "2026-07-01"})
    answer = admin.call("patch", f"expenses/{e['id']}/", {"amount": "400"})
    print("AFTER PAUSE EDIT", answer.status_code, answer.data)
    print(admin.ok("get", f"expenses/?budget={care['id']}")["totals"])
    print(BudgetPeriod.objects.values_list("starts_on", "state"))


def test_real_move_to_the_project_of_another_client(admin, make_project, make_client, make_item, web, bakery):
    shop = make_project("SHP")
    make_client("Shop", shop)
    b = admin.make_budget([DESIGN], client_id=str(bakery.id))
    item = make_item(web)
    admin.ok("put", f"projects/{web.id}/issues/{item.id}/line/", {"service_id": b["lines"][0]["id"]})
    from plane.db.models import State
    state = State.objects.filter(project=shop).first() or State.objects.create(name="Todo", group="unstarted", project=shop, workspace=shop.workspace)
    answer = admin.call("post", "bulk-changes/", {"kind": "move", "issue_ids": [str(item.id)], "project_id": str(shop.id), "state_id": str(state.id)})
    print("REAL MOVE", answer.status_code, getattr(answer, "data", None), WorkItemService.objects.filter(issue=item).values("service_id", "project_id"), admin.call("get", f"projects/{shop.id}/issues/{item.id}/line/").data)


def test_the_list_says_nothing_about_people_without_cost(admin, web, bakery, worked):
    b = admin.make_budget([DESIGN], project_id=str(web.id))
    worked(b["lines"][0]["id"], 10, admin)
    rows = admin.ok("get", "budgets/?with_profit=true")
    row = next(r for r in rows["budgets"] if r["id"] == b["id"])
    print("LIST", {k: row.get(k) for k in ("cost", "profit", "margin", "other_costs", "people_without_cost")}, admin.ok("get", f"budgets/{b['id']}/profit/")["people_without_cost"])
