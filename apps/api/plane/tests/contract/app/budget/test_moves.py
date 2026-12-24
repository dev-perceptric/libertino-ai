# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Moving a line with everything on it, or only some time and expenses, to another budget of the same client."""

import pytest

from plane.db.models import (
    Budget,
    BudgetWarning,
    Expense,
    Invoice,
    InvoiceLine,
    InvoiceTime,
    Service,
    TimeEntry,
    WorkItemService,
)
from plane.tests.contract.app.budget.conftest import HOUR, Person
from plane.tests.northside import at_once

pytestmark = [pytest.mark.contract, pytest.mark.django_db]

DESIGN = {"name": "Design", "quantity": "40", "price": "100"}
BUILDING = {"name": "Building", "billing": "fixed", "price": "6000", "planned_minutes": 60 * HOUR}
PHOTOS = {"name": "Photos", "billing": "cost", "price": "800"}


@pytest.fixture
def website(admin, web, bakery, worked):
    """10 hours of design, and 30 of the 60 hours of building."""
    budget = admin.make_budget([DESIGN, BUILDING, PHOTOS], name="Website", project_id=str(web.id))
    worked(_line(budget), 10, admin)
    worked(_line(budget, 1), 30, admin)
    return budget


@pytest.fixture
def phase_two(admin, web, bakery):
    return admin.make_budget([{"name": "Text", "quantity": "5", "price": "80"}], name="Two", project_id=str(web.id))


def _line(budget, index=0):
    return budget["lines"][index]["id"]


def _move(budget, index=0):
    return f"budgets/{budget['id']}/lines/{_line(budget, index)}/move/"


def _some(budget):
    return f"budgets/{budget['id']}/move-entries/"


def _numbers(someone, budget):
    answer = someone.budget(budget)
    return answer["total"], answer["used"]


class TestALine:
    def test_it_takes_its_time_and_expenses(self, admin, website, phase_two, spent):
        spent(website, 50, _line(website))
        before = Service.objects.get(pk=_line(website)).version
        assert _numbers(admin, website) == ("10800.00", "4000.00")
        answer = admin.ok("post", _move(website), {"budget_id": phase_two["id"]})
        assert answer["budget"]["id"] == phase_two["id"]
        assert [line["name"] for line in answer["budget"]["lines"]] == ["Text", "Design"]
        assert _numbers(admin, website) == ("6800.00", "3000.00")
        assert _numbers(admin, phase_two) == ("4400.00", "1000.00")
        assert str(Expense.objects.get().budget_id) == phase_two["id"]
        assert Service.objects.get(pk=_line(website)).version == before + 1

    def test_a_deleted_expense_goes_along(self, admin, website, phase_two, spent):
        """Its line can't be on another budget than it is."""
        expense = spent(website, 50, _line(website))
        Expense.objects.filter(pk=expense.pk).delete()
        admin.ok("post", _move(website), {"budget_id": phase_two["id"]})
        assert str(Expense.all_objects.get().budget_id) == phase_two["id"]

    def test_the_section_stays_behind(self, admin, website, phase_two):
        section = admin.ok("post", f"budgets/{website['id']}/sections/", {"name": "One"})["sections"][0]
        Service.objects.filter(pk=_line(website)).update(section=section["id"])
        admin.ok("post", _move(website), {"budget_id": phase_two["id"]})
        assert Service.objects.get(pk=_line(website)).section_id is None

    def test_a_preview_changes_nothing(self, admin, web, website, make_project, make_item, bakery, worked, spent):
        shop = make_project("SHP")
        worked(_line(website), 1, admin, date="2026-11-30")
        spent(website, 50, _line(website))
        for project in (web, shop):
            WorkItemService.objects.create(issue=make_item(project), project=project, service_id=_line(website))
        later = admin.make_budget([DESIGN], project_id=str(web.id), starts_on="2026-12-01")
        data = {"budget_id": later["id"], "preview": True}
        assert admin.ok("post", _move(website), data) == {
            **{"entries": 2, "minutes": 11 * HOUR, "expenses": 1},
            **{"outside_dates": 1, "unlinked_work_items": 1},
            # Planning is off here
            **{"bookings": 0, "people_added": [], "others_added": 0},
        }
        assert str(Service.objects.get(pk=_line(website)).budget_id) == website["id"]

    def test_planned_hours_stay_when_the_link_goes(self, admin, web, website, make_project, make_item, phase_two):
        shop = make_project("SHP")
        items = [make_item(web), make_item(shop), make_item(shop)]
        for item, minutes in zip(items, (60, 120, None)):
            fields = {"project": item.project, "service_id": _line(website), "planned_minutes": minutes}
            WorkItemService.objects.create(issue=item, **fields)
        admin.ok("post", _move(website), {"budget_id": phase_two["id"]})
        rows = dict(WorkItemService.objects.values_list("issue_id", "planned_minutes"))
        assert rows == {items[0].id: 60, items[1].id: 120}
        assert WorkItemService.objects.get(issue=items[1]).service_id is None

    def test_what_stays_where_it_is(self, admin, web, website, make_client, make_project, bakery, invoices, spent):
        shop = make_project("SHP")
        make_client("Shop", shop)
        path = _move(website)

        def refused(**fields):
            return admin.refused("post", path, {"budget_id": admin.make_budget([DESIGN], **fields)["id"]})[0]

        assert refused(project_id=str(shop.id)) == "Pick a budget of the same client."
        text = "This budget is in EUR and the line is in USD, so it can't move there."
        assert refused(project_id=str(web.id), currency="EUR") == text
        done = admin.make_budget([DESIGN], project_id=str(web.id))
        Budget.objects.filter(pk=done["id"]).update(state="finished")
        assert admin.refused("post", path, {"budget_id": done["id"]})[0] == "Both budgets need to be open."
        assert "Pick another one" in admin.refused("post", path, {"budget_id": website["id"]})[0]
        other = {"budget_id": admin.make_budget([DESIGN], project_id=str(web.id))["id"]}
        expense = spent(website, 50, _line(website))
        draft = Invoice.objects.create(workspace=web.workspace, client=bakery, currency="USD")
        row = InvoiceLine.objects.create(invoice=draft)
        InvoiceTime.objects.create(line=row, service_id=_line(website), expense=expense)
        text = "This is on a draft invoice for Bakery. Take it off the draft first."
        assert admin.refused("post", path, other)[0] == text
        draft.delete()
        invoices.expense(expense.id)
        assert admin.refused("post", path, other)[0] == "This line is on an invoice, so it stays here."
        Budget.objects.filter(pk=website["id"]).update(state="finished")
        assert admin.refused("post", path, other)[0] == "Both budgets need to be open."
        assert str(Service.objects.get(pk=_line(website)).budget_id) == website["id"]

    def test_a_day_with_other_hours(self, admin, web, bakery, phase_two):
        budget = admin.make_budget([{**DESIGN, "unit": "day"}], project_id=str(web.id))
        Budget.objects.filter(pk=budget["id"]).update(hours_per_day=8)
        Budget.objects.filter(pk=phase_two["id"]).update(hours_per_day=7)
        text = "A day has 8 hours on this budget and 7 on the other one. Change the line to hours first."
        assert admin.refused("post", _move(budget), {"budget_id": phase_two["id"]})[0] == text
        Budget.objects.filter(pk=phase_two["id"]).update(hours_per_day=8)
        admin.ok("post", _move(budget), {"budget_id": phase_two["id"]})

    def test_warnings_follow_it(self, admin, website, phase_two):
        BudgetWarning.objects.create(budget_id=website["id"], service_id=_line(website), level=1, is_reached=True)
        admin.ok("post", _move(website), {"budget_id": phase_two["id"]})
        assert str(BudgetWarning.objects.get().budget_id) == phase_two["id"]

    def test_both_histories_say_so(self, admin, website, phase_two):
        admin.ok("post", _move(website), {"budget_id": phase_two["id"]})
        for budget, side in ((website, "old"), (phase_two, "new")):
            row = admin.ok("get", f"activity/budget/{budget['id']}/")["results"][0]
            assert (row["field"], row[side]["name"]) == ("line", "Design")

    def test_a_retainer(self, admin, web, website):
        care = admin.make_retainer(project_id=str(web.id))
        text = "Lines of a retainer stay where they are. You can move its time and expenses."
        assert admin.refused("post", _move(website), {"budget_id": care["id"]})[0] == text
        assert admin.refused("post", _move(care), {"budget_id": website["id"]})[0] == text

    def test_a_note_closes_where_nobody_reads_notes(self, admin, bakery, website, phase_two):
        TimeEntry.objects.update(note="CANARY", note_shared_with=bakery)
        admin.ok("post", _move(website), {"budget_id": phase_two["id"]})
        assert TimeEntry.objects.get(service=_line(website)).note_shared_with is None
        assert TimeEntry.objects.exclude(service=_line(website)).get().note_shared_with == bakery


class TestSomeOfIt:
    def test_to_the_other_budget(self, admin, website, phase_two, worked, spent):
        first = TimeEntry.objects.get(service=_line(website))
        moved = [worked(_line(website), 1, admin) for _ in range(2)]
        expense = spent(website, 50)
        ids = [str(entry.id) for entry in moved]
        data = {"service_id": _line(phase_two), "entry_ids": ids, "expense_ids": [str(expense.id)]}
        assert admin.ok("post", _some(website), data)["budget"]["used"] == "160.00"
        assert [str(entry.service_id) for entry in TimeEntry.objects.filter(id__in=ids)] == [_line(phase_two)] * 2
        first.refresh_from_db()
        assert str(first.service_id) == _line(website)
        expense.refresh_from_db()
        assert (str(expense.budget_id), str(expense.service_id)) == (phase_two["id"], _line(phase_two))
        value = {"entries": 2, "minutes": 2 * HOUR, "expenses": 1}
        for budget, side in ((website, "old"), (phase_two, "new")):
            row = admin.ok("get", f"activity/budget/{budget['id']}/")["results"][0]
            assert (row["field"], row[side]["name"], row[side]["value"]) == ("moved_time", "Text", value)

    def test_to_another_line_of_the_same_budget(self, admin, website):
        entry = TimeEntry.objects.get(service=_line(website))
        admin.ok("post", _some(website), {"service_id": _line(website, 1), "entry_ids": [str(entry.id)]})
        assert [line["worked_minutes"] for line in admin.budget(website)["lines"]] == [0, 40 * HOUR, 0]

    def test_someone_else_was_first(self, admin, website, phase_two, southside, spent):
        entries = list(TimeEntry.objects.order_by("minutes"))
        TimeEntry.objects.filter(pk=entries[1].pk).update(service=_line(phase_two))
        text = "Some of these aren't on this budget anymore. Load the page again."
        theirs = Expense.objects.create(
            **{"workspace": southside.client.workspace, "number": "EXP-9", "text": "x", "currency": "USD"},
            **{"payer": "us", "amount": 5, "net_amount": 5, "date": "2026-12-10", "budget_id": southside.plan["id"]},
        )
        for ids in ({"entry_ids": [str(entry.id) for entry in entries]}, {"expense_ids": [str(theirs.id)]}):
            answer = admin.call("post", _some(website), {"service_id": _line(phase_two), **ids})
            assert (answer.status_code, answer.data["error"]) == (409, text)
        assert str(TimeEntry.objects.get(pk=entries[0].pk).service_id) == _line(website)
        theirs.refresh_from_db()
        assert str(theirs.budget_id) == southside.plan["id"]

    def test_what_the_client_pays_goes_on_a_cost_line(self, admin, website, phase_two, spent):
        expense = spent(website, 50, billed=60)
        data = {"service_id": _line(phase_two), "expense_ids": [str(expense.id)]}
        text = "Pick a line for costs. Hours and fixed prices can't take this expense."
        assert admin.refused("post", _some(website), data) == (text, "service_id")
        admin.ok("post", _some(website), {**data, "service_id": _line(website, 2)})
        entry = TimeEntry.objects.get(service=_line(website))
        done = admin.ok("post", _some(website), {"service_id": _line(website, 2), "entry_ids": [str(entry.id)]})
        assert (done["budget"]["lines"][2]["worked_minutes"], done["budget"]["lines"][2]["used"]) == (600, "60.00")

    def test_a_full_line(self, admin, website, phase_two):
        Service.objects.filter(pk=_line(phase_two)).update(when_used_up="stop")
        entry = TimeEntry.objects.get(service=_line(website))
        data = {"service_id": _line(phase_two), "entry_ids": [str(entry.id)]}
        text, field = admin.refused("post", _some(website), data)
        assert (field, "Pick fewer entries" in text) == ("entry_ids", True)
        entry.refresh_from_db()
        assert str(entry.service_id) == _line(website)

    def test_what_is_on_an_invoice(self, admin, website, phase_two, invoices, spent):
        entry, expense = TimeEntry.objects.get(service=_line(website)), spent(website, 50)
        invoices.expense(expense.id)
        invoices.line(_line(website), 1000, minutes=10 * HOUR, entry=entry)
        for data in ({"entry_ids": [str(entry.id)]}, {"expense_ids": [str(expense.id)]}):
            text, field = admin.refused("post", _some(website), {"service_id": _line(phase_two), **data})
            assert ("invoice" in text, field) == (True, next(iter(data)))

    @pytest.mark.parametrize("which", ["website", "phase_two"])
    def test_a_finished_budget(self, admin, website, phase_two, which):
        finished = {"website": website, "phase_two": phase_two}[which]
        Budget.objects.filter(pk=finished["id"]).update(state="finished")
        data = {"service_id": _line(phase_two), "entry_ids": [str(TimeEntry.objects.first().id)]}
        assert admin.refused("post", _some(website), data)[0] == "Both budgets need to be open."

    def test_nonsense(self, admin, website, phase_two):
        line = {"service_id": _line(phase_two)}
        for data in (line, {**line, "entry_ids": ["x"]}, {**line, "entry_ids": None}, {"entry_ids": [_line(website)]}):
            assert admin.refused("post", _some(website), data)[1] in ("entry_ids", "service_id")

    def test_a_retainer(self, admin, person, web, bakery, item, worked, clock):
        clock("2026-07-20 12:00:00")
        care = admin.make_retainer(project_id=str(web.id), paused_from="2026-08-01", paused_until="2026-08-31")
        ada = person(money="own", projects=[web], name="Ada")
        project = ada.make_budget([DESIGN], project_id=str(web.id))
        Budget.objects.filter(pk=care["id"]).update(owner=ada.user)
        june, july, august = [
            str(worked(_line(project), 1, ada, date=day).id) for day in ("2026-06-10", "2026-07-10", "2026-08-10")
        ]

        def move(someone, entry, to=care, source=project):
            return someone.call("post", _some(source), {"service_id": _line(to), "entry_ids": [entry]})

        assert move(ada, july).status_code == 200
        answer = move(ada, august)
        text = "Design has no open month for August 10. Pick another line, or leave that day out."
        assert (answer.status_code, answer.data["error"]) == (400, text)
        Budget.objects.get(pk=care["id"]).periods.filter(starts_on="2026-06-01").update(state="closed")
        assert move(ada, june).status_code == 400
        assert move(admin, june).status_code == 200
        answer = move(ada, june, to=project, source=care)
        assert (answer.status_code, answer.data["error"].startswith("June is closed")) == (400, True)
        assert move(admin, june, to=project, source=care).status_code == 200


def test_a_note_edit_leaves_it_where_it_was_put(admin, web, website, item):
    """The entry is from before the other budget starts. Only a new day picks a line again."""
    later = admin.make_budget([{**DESIGN, "name": "Later"}], project_id=str(web.id), starts_on="2026-12-12")
    entry = TimeEntry.objects.get(service=_line(website))
    admin.ok("post", _some(website), {"service_id": _line(later), "entry_ids": [str(entry.id)]})
    admin.call("patch", f"time/entries/{entry.id}/", {"note": "Header"})
    entry.refresh_from_db()
    assert (str(entry.service_id), entry.note) == (_line(later), "Header")
    admin.call("patch", f"time/entries/{entry.id}/", {"date": "2026-12-09"})
    entry.refresh_from_db()
    assert str(entry.service_id) != _line(later)


class TestWhoMay:
    def test_both_have_to_be_theirs(self, admin, person, web, website, phase_two, southside):
        ada = person(money="own", projects=[web], name="Ada")
        own = ada.make_budget([DESIGN], project_id=str(web.id))
        entry = str(TimeEntry.objects.get(service=_line(website)).id)
        # Someone else looks after the other one
        assert ada.call("post", _move(own), {"budget_id": phase_two["id"]}).status_code == 404
        assert ada.call("post", _move(website), {"budget_id": own["id"]}).status_code == 403
        some = {"service_id": _line(own), "entry_ids": [entry]}
        assert ada.call("post", _some(website), some).status_code == 403
        assert ada.call("post", _some(own), {**some, "service_id": _line(phase_two)}).status_code == 404
        for someone in (person(projects=[web]), person(role=5, projects=[web])):
            assert someone.call("post", _move(website), {"budget_id": phase_two["id"]}).status_code == 403
            assert someone.call("post", _some(website), some).status_code == 403

    def test_another_workspace(self, admin, website, phase_two, southside):
        entry = str(TimeEntry.objects.get(service=_line(website)).id)
        assert admin.call("post", _move(website), {"budget_id": southside.plan["id"]}).status_code == 404
        assert southside.call("post", _move(website), {"budget_id": southside.plan["id"]}).status_code == 404
        some = {"service_id": _line(southside.plan), "entry_ids": [entry]}
        assert admin.call("post", _some(website), some).status_code == 404
        assert southside.call("post", _some(southside.plan), {**some, "entry_ids": [entry]}).status_code == 409
        # A line of another budget in the address
        path = f"budgets/{website['id']}/lines/{_line(phase_two)}/move/"
        assert admin.call("post", path, {"budget_id": phase_two["id"]}).status_code == 404


@pytest.mark.django_db(transaction=True)
def test_two_moves_that_cross(admin, website, phase_two):
    calls = [(website, phase_two), (phase_two, website)]
    answers = at_once(
        *[
            lambda source=source, target=target: Person(admin.user).post(
                f"{admin.base}/{_move(source)}", {"budget_id": target["id"]}, format="json"
            )
            for source, target in calls
        ]
    )
    assert [answer.status_code for answer in answers] == [200, 200]
    names = [[line["name"] for line in admin.budget(budget)["lines"]] for budget in (website, phase_two)]
    assert names == [["Building", "Photos", "Text"], ["Design"]]
