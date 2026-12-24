# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Who sees amounts. Every answer is searched for them, so a new field can't slip through."""

import pytest
from django.db import connection
from django.test.utils import CaptureQueriesContext
from django.utils import timezone

from plane.db.models import ClientCompanyProject, ClientContact, ProjectMember, WorkspaceMember
from plane.tests.contract.app.budget.conftest import HOUR, Person
from plane.tests.factories import UserFactory
from plane.utils.modules import turn_on

pytestmark = [pytest.mark.contract, pytest.mark.django_db]

# Numbers that appear nowhere else, so they're easy to find back
RATE, PRICE = "87.65", "123.45"
LINE = {"name": "Design", "quantity": "40", "price": PRICE, "discount": "7.89"}
NOTE, ORDER = "Agreed on the phone", "PO-5566"
MONTH = "start=2026-12-01&end=2026-12-31"
MONEY_FIELDS = {
    *("price", "discount", "total", "used", "earned", "left", "worth", "hourly_rate", "po_number", "note"),
    *("used_of_total", "used_open", "client_price", "money_access", "fee", "rough_value", "amount", "counts_as"),
    *("invoiced", "to_invoice", "on_drafts", "over_amount"),
    *("subtotal", "tax", "usual", "still_to_pay", "agreed", "bank"),
    *("cost", "people_cost", "expense_cost", "other_costs", "profit", "margin", "hour_brought_in", "hour_agreed"),
    *("markup", "billable_amount", "net_amount", "totals", "off_lines", "nothing_more_note"),
}


def _fields(data):
    """Every field name in an answer, however deep."""
    if isinstance(data, dict):
        return set(data) | {name for value in data.values() for name in _fields(value)}
    if isinstance(data, (list, tuple)):
        return {name for value in data for name in _fields(value)}
    return set()


def _member(person):
    return WorkspaceMember.objects.get(member=person.user)


@pytest.fixture
def budget(admin, web, item, bakery):
    bakery.hourly_rate = RATE
    bakery.save()
    budget = admin.make_budget([LINE], project_id=str(web.id), note=NOTE, po_number=ORDER)
    admin.logged(item, minutes=90)
    return admin.budget(budget)


def _pages(budget, item):
    base = f"budgets/{budget['id']}"
    return [
        *("budgets/", f"{base}/", f"{base}/time/", f"{base}/unplaced/", "kinds-of-work/", "clients/", "members/"),
        f"activity/budget/{budget['id']}/",
        *(f"time/?{MONTH}", f"time/entries/?{MONTH}", f"projects/{item.project_id}/overview/"),
        *(f"projects/{item.project_id}/issues/{item.id}/{page}/" for page in ("time", "line", "hours")),
        f"projects/{item.project_id}/time/lines/?date=2026-12-10",
        *("time/week/?day=2026-12-10", "time/unfinished/", "time/changes/"),
        *("expenses/", f"expenses/?budget={budget['id']}", f"projects/{item.project_id}/issues/?with_hours=true"),
    ]


def _harmless(page):
    """A list says how many there are, or how many hours. An entry has a note."""
    if "expenses" in page or "with_hours" in page:
        return {"total"}
    return {"note", "total"} if any(word in page for word in ("time", "unplaced", "activity")) else set()


class TestSomeoneWithoutMoney:
    def test_no_answer_holds_an_amount(self, budget, item, web, person):
        omar = person(projects=[web])
        for page in _pages(budget, item):
            response = omar.call("get", page)
            assert response.status_code == 200, page
            found = _fields(response.data) & (MONEY_FIELDS - _harmless(page))
            assert not found, (page, found)
            text = response.content.decode()
            for secret in (RATE, PRICE, "7.89", NOTE, ORDER):
                assert secret not in text, (page, secret)

    def test_a_retainer_neither(self, admin, item, web, person):
        """Not the fee, not a price that changes next month, and not why hours were corrected."""
        line = {**LINE, "unused": "roll_over", "extra": "billed"}
        fields = {"project_id": str(web.id), "starts_on": "2026-11-01", "note": NOTE, "po_number": ORDER}
        plan = admin.make_retainer([line], **fields)
        admin.logged(item, minutes=24 * HOUR, date="2026-12-10")
        plan = admin.budget(plan)
        line, period = plan["lines"][0], plan["period"]["id"]
        path = f"budgets/{plan['id']}/lines/{line['id']}/"
        admin.ok("patch", path, {"version": line["version"], "price": "654.32"})
        path = f"budgets/{plan['id']}/periods/{period}/lines/{line['id']}/correction/"
        admin.ok("put", path, {"minutes": -30 * HOUR, "note": "Between us"})
        assert "654.32" in str(admin.budget(plan)["lines"][0]["upcoming"])
        omar = person(projects=[web])
        for page in [*_pages(plan, item), f"budgets/{plan['id']}/?period={period}"]:
            response = omar.call("get", page)
            assert response.status_code == 200, page
            assert not _fields(response.data) & (MONEY_FIELDS - _harmless(page)), page
            for secret in (RATE, PRICE, "654.32", "Between us", NOTE, ORDER):
                assert secret not in response.content.decode(), (page, secret)
        seen = omar.budget(plan)
        assert (seen["lines"][0]["upcoming"], "extra" in seen["period"]) == (None, False)

    def test_the_same_page_in_hours(self, budget, web, person):
        seen = person(projects=[web]).budget(budget)
        assert (seen["used_minutes"], seen["left_minutes"]) == (90, 40 * HOUR - 90)
        assert (seen["can_edit"], seen["lines"][0]["name"]) == (False, "Design")

    def test_nothing_can_be_changed(self, ws, budget, item, web, bakery, person):
        turn_on(ws, "billing")
        omar = person(projects=[web])
        base, line = f"budgets/{budget['id']}/", budget["lines"][0]
        new = {"name": "Mine", "project_id": str(web.id)}
        for method, path, data in [
            ("post", "budgets/", new),
            ("patch", base, {"name": "Mine"}),
            ("delete", base, None),
            ("get", f"{base}suggestions/", None),
            ("post", f"{base}lines/", {"lines": [LINE]}),
            ("patch", f"{base}lines/{line['id']}/", {"version": line["version"], "price": "1"}),
            ("delete", f"{base}lines/{line['id']}/", None),
            ("post", f"{base}periods/", None),
            ("put", f"{base}periods/{line['id']}/lines/{line['id']}/correction/", {"minutes": 60, "note": "Mine"}),
            ("delete", f"{base}periods/{line['id']}/lines/{line['id']}/correction/", None),
            ("post", f"{base}sections/", {"name": "Mine"}),
            ("post", f"{base}order/", {"sections": [], "lines": []}),
            ("post", f"{base}unplaced/", {"service_id": line["id"], "entry_ids": [line["id"]]}),
            ("get", f"{base}invoicing/", None),
            ("patch", f"{base}invoicing/", {"bills_at": "end"}),
            ("post", f"{base}invoicing/draft/", {"period_id": line["id"]}),
            ("get", f"{base}lines/{line['id']}/payment-plan/", None),
            ("put", f"{base}lines/{line['id']}/payment-plan/", {"equal": 2}),
            ("delete", f"{base}lines/{line['id']}/payment-plan/", None),
            ("post", f"{base}payment-plan-parts/{line['id']}/draft/", None),
            ("get", "rate-cards/", None),
            ("patch", "rate-cards/", {"client_id": str(bakery.id), "hourly_rate": "1"}),
            ("post", "rate-lines/", {"name": "Mine", "price": "1"}),
            ("post", "kinds-of-work/", {"name": "Mine"}),
            ("get", "dashboards/chart/?measure=worth", None),
            ("patch", "time/settings/", {"week_starts_on": 0}),
            ("get", f"{base}profit/", None),
            ("get", f"{base}finish/", None),
            ("post", f"{base}finish/", {}),
            ("post", f"{base}lines/{line['id']}/move/", {"budget_id": budget["id"], "preview": True}),
            ("post", f"{base}move-entries/", {"service_id": line["id"], "entry_ids": [line["id"]]}),
            ("get", "person-costs/", None),
            ("post", "person-costs/", {"user_id": str(omar.user.id), "amount": "1"}),
            ("patch", "person-costs/settings/", {"people_see_own": True}),
        ]:
            assert omar.call(method, path, data).status_code == 403, (method, path)

    def test_budgets_of_other_projects_stay_hidden(self, budget, person, make_project):
        elsewhere = person(projects=[make_project("OTH")])
        assert elsewhere.ok("get", "budgets/") == {"can_create": False, "budgets": []}
        assert elsewhere.call("get", f"budgets/{budget['id']}/").status_code == 404

    def test_a_warning_never_gives_an_amount_away(self, admin, web, item, person):
        # The money is gone after an hour, and most of the hours are still there
        lines = [
            {"name": "Lead", "quantity": "1", "price": "1000"},
            {"name": "Rest", "quantity": "9", "price": "1"},
        ]
        budget = admin.make_budget(lines, project_id=str(web.id))
        admin.logged(item, minutes=2 * HOUR, service_id=budget["lines"][0]["id"])
        assert admin.budget(budget)["attention"] == "over"
        assert person(projects=[web]).budget(budget)["attention"] == ""


class TestSomeoneWithTheirOwnBudgets:
    def test_amounts_of_their_own_and_hours_of_the_rest(self, budget, web, person):
        mia = person(money="own", projects=[web], name="Mia")
        mine = mia.make_budget([LINE], project_id=str(web.id))
        assert (mine["owner_name"], mine["can_edit"], mine["total"]) == ("Mia Diaz", True, "4548.39")
        rows = {row["id"]: row for row in mia.ok("get", "budgets/")["budgets"]}
        assert "total" in rows[mine["id"]] and "total" not in rows[budget["id"]]
        assert "price" not in mia.budget(budget)["lines"][0]
        assert mia.call("patch", f"budgets/{budget['id']}/", {"name": "Mine"}).status_code == 403
        assert mia.ok("get", f"budgets/{mine['id']}/suggestions/")

    def test_what_all_time_is_worth_stays_hidden(self, budget, web, person):
        mia = person(money="own", projects=[web])
        assert "worth" not in _fields(mia.ok("get", f"time/?{MONTH}"))
        assert "hourly_rate" not in _fields(mia.ok("get", "clients/"))
        assert mia.call("get", "rate-cards/").status_code == 403

    def test_they_keep_their_budget_and_stay_in_their_projects(self, web, bakery, person, make_project, make_client):
        mia, omar = person(money="own", projects=[web]), person(projects=[web])
        mine = mia.make_budget(project_id=str(web.id))
        assert mine["can_set_owner"] is False
        give = {"owner_id": str(omar.user.id)}
        assert mia.call("patch", f"budgets/{mine['id']}/", give).status_code == 403
        hidden = make_project("HID")
        make_client("Books", hidden)
        answer = mia.call("post", "budgets/", {"name": "Peek", "project_id": str(hidden.id)})
        assert (answer.status_code, answer.data["field"]) == (400, "project_id")

    def test_a_client_they_do_not_work_for_never_shows_its_prices(
        self, admin, web, bakery, person, make_project, make_client
    ):
        """Without a project, any client could be picked, and a new line would copy their rate."""
        secret = make_client("Secret", make_project("HID"), hourly_rate=RATE)
        loose = make_client("Loose", hourly_rate=RATE)
        mia = person(money="own", projects=[web])
        for client in (secret, loose):
            data = {"name": "Peek", "client_id": str(client.id), "lines": [{"name": "Peek"}]}
            answer = mia.call("post", "budgets/", data)
            assert (answer.status_code, answer.data["field"]) == (400, "client_id")
        # Their own client is fine without a project
        mine = mia.make_budget([{"name": "Calls"}], client_id=str(bakery.id))
        assert mine["lines"][0]["price"] == "90.00"
        url = f"budgets/{mine['id']}/"
        in_project = mia.make_budget(project_id=str(web.id))
        for change in ({"client_id": str(secret.id)}, {"client_id": str(secret.id), "project_id": None}):
            for path in (url, f"budgets/{in_project['id']}/"):
                assert mia.call("patch", path, change).status_code == 400
        # An admin can still pick anybody, and what's there already stays
        moved = admin.ok("patch", url, {"client_id": str(secret.id)})
        assert moved["client_name"] == "Secret"
        assert mia.ok("patch", url, {"project_id": None, "name": "Calls"})["client_name"] == "Secret"

    def test_a_budget_that_changes_hands_at_the_same_moment(self, web, bakery, person):
        """Whoever changes it takes turns with others, and a note never writes an old owner back."""
        mia = person(money="own", projects=[web])
        mine = mia.make_budget(project_id=str(web.id))
        for method, data in (("patch", {"note": "x"}), ("delete", None)):
            with CaptureQueriesContext(connection) as queries:
                mia.ok(method, f"budgets/{mine['id']}/", data)
            sql = [query["sql"] for query in queries if '"budgets"' in query["sql"]]
            # Loaded with a lock, so the check who owns it still holds when it's saved
            assert "FOR UPDATE" in sql[0], sql[0]
            saved = [row for row in sql if row.startswith('UPDATE "budgets"')]
            assert saved
            assert method == "delete" or not [row for row in saved if '"owner_id" =' in row or '"name" =' in row]


class TestTimeInProjectsTheyAreNotIn:
    """A budget can hold time from a project the reader isn't in. Its hours count, and its work stays private."""

    PRIVATE = ("work_item", "note", "issue_id", "project_id")

    @pytest.fixture
    def secret(self, admin, bakery, make_project, make_item, web):
        hidden = make_project("PRV")
        ClientCompanyProject.objects.create(company=bakery, project=hidden)
        budget = admin.make_budget([LINE], client_id=str(bakery.id))
        line_id = budget["lines"][0]["id"]
        admin.logged(make_item(hidden), minutes=30, note="private note", service_id=line_id)
        admin.logged(make_item(web), minutes=60, note="public note", service_id=line_id)
        return admin.ok("patch", f"budgets/{budget['id']}/", {"project_id": str(web.id)})

    def test_the_hours_count_and_the_work_stays_private(self, admin, secret, web, person):
        url = f"budgets/{secret['id']}/time/"
        for reader in (person(projects=[web]), person(money="all", projects=[web])):
            answer = reader.ok("get", url)
            hidden = next(entry for entry in answer["entries"] if entry["minutes"] == 30)
            assert [hidden[field] for field in self.PRIVATE] == ["", "", None, None]
            assert (hidden["is_hidden"], hidden["can_edit"]) == (True, False)
            shown = next(entry for entry in answer["entries"] if entry["minutes"] == 60)
            assert (shown["note"], shown["is_hidden"]) == ("public note", False)
            assert "private note" not in str(answer) and "PRV" not in str(answer)
        assert "private note" in str(admin.ok("get", url))

    def test_an_owner_who_left_the_project(self, admin, web, item, person):
        mia = person(money="own", projects=[web])
        budget = mia.make_budget([LINE, {"name": "Rest"}], project_id=str(web.id))
        assert budget["can_place_time"] is True
        ProjectMember.objects.filter(member=mia.user).update(is_active=False)
        entry = admin.logged(item, note="private note", service_id=None)
        admin.logged(item, note="private note", service_id=budget["lines"][0]["id"])
        for page in ("time", "unplaced"):
            answer = mia.ok("get", f"budgets/{budget['id']}/{page}/")
            assert (answer["total"], answer["entries"][0]["work_item"]) == (1, "")
            assert "private note" not in str(answer)
        # They can't tell what it is, so someone in the project places it
        assert mia.budget(budget)["can_place_time"] is False
        data = {"service_id": budget["lines"][0]["id"], "entry_ids": [entry["id"]]}
        assert mia.call("post", f"budgets/{budget['id']}/unplaced/", data).status_code == 403
        assert admin.ok("post", f"budgets/{budget['id']}/unplaced/", data)["unplaced_minutes"] == 0


class TestSomeoneWithEverything:
    def test_sees_what_admins_see(self, admin, budget, item, person):
        lena = person(money="all")
        # She isn't in the project, so placing its time is for someone who is
        assert lena.budget(budget) == {**admin.budget(budget), "can_place_time": False}
        assert lena.ok("get", "rate-cards/") == admin.ok("get", "rate-cards/")
        assert lena.ok("get", "clients/")[0]["hourly_rate"] == float(RATE)
        assert "worth" in _fields(lena.ok("get", f"budgets/{budget['id']}/time/"))
        assert "money_access" not in _fields(lena.ok("get", "members/"))

    def test_can_hand_a_budget_to_someone(self, budget, web, person):
        lena, mia = person(money="all"), person(money="own", projects=[web], name="Mia")
        assert "total" not in mia.budget(budget)
        assert lena.budget(budget)["can_set_owner"] is True
        lena.ok("patch", f"budgets/{budget['id']}/", {"owner_id": str(mia.user.id)})
        assert mia.budget(budget)["total"] == budget["total"]


class TestTheSetting:
    def _set(self, admin, person, value):
        return admin.call("patch", f"members/{_member(person).id}/", {"money_access": value})

    def test_only_an_admin_changes_it_and_it_counts_right_away(self, admin, budget, web, person):
        omar, peer = person(projects=[web]), person(money="all", projects=[web])
        assert self._set(peer, omar, "all").status_code == 403
        assert "total" not in omar.budget(budget)
        assert self._set(admin, omar, "all").status_code == 200
        assert "total" in omar.budget(budget)
        assert self._set(admin, omar, "none").status_code == 200
        assert "total" not in omar.budget(budget)
        assert self._set(admin, omar, "some").status_code == 400
        both = {"money_access": "all", "role": 20}
        assert admin.call("patch", f"members/{_member(omar).id}/", both).status_code == 400

    def test_inviting_someone_who_is_here_does_not_tell(self, person):
        omar, lena = person(), person(money="all")
        answer = omar.call("post", "invitations/", {"emails": [{"email": lena.user.email, "role": 5}]})
        assert answer.status_code == 400
        assert [set(row) for row in answer.data["workspace_users"]] == [{"id", "member", "role"}]

    def test_saving_a_view_never_puts_it_back(self, person, monkeypatch):
        lena = person(money="all")
        real = WorkspaceMember.save

        def after_an_admin_took_it_away(member, *args, **kwargs):
            WorkspaceMember.objects.filter(pk=member.pk).update(money_access="none")
            return real(member, *args, **kwargs)

        monkeypatch.setattr(WorkspaceMember, "save", after_an_admin_took_it_away)
        assert lena.call("post", "workspace-views/", {"view_props": {"x": 1}}).status_code == 204
        assert (_member(lena).money_access, _member(lena).view_props) == ("none", {"x": 1})

    def test_admins_see_who_has_it(self, admin, person):
        omar = person(money="own")
        rows = {str(row["member"]["id"]): row["money_access"] for row in admin.ok("get", "members/")}
        assert rows[str(omar.user.id)] == "own"

    def test_guests_never_have_it(self, admin, budget, web, person):
        guest = person(money="all", projects=[web], role=5)
        assert guest.call("get", "budgets/").status_code == 403
        assert guest.call("get", f"budgets/{budget['id']}/").status_code == 403
        assert self._set(admin, guest, "all").status_code == 400

        # It doesn't come back with another role
        omar = person(money="all", projects=[web])
        for role in (5, 15):
            assert admin.call("patch", f"members/{_member(omar).id}/", {"role": role}).status_code == 200
        assert _member(omar).money_access == "none"

    def test_it_is_gone_when_someone_leaves(self, admin, budget, web, person):
        omar, mia = person(money="all", projects=[web]), person(money="own", projects=[web])
        assert admin.call("delete", f"members/{_member(omar).id}/").status_code == 204
        assert omar.call("get", "budgets/").status_code == 403
        assert mia.call("post", "members/leave/").status_code == 204
        assert {_member(who).money_access for who in (omar, mia)} == {"none"}


class TestCostAndProfit:
    """What an hour costs and what something was bought for, in every answer there is."""

    COST, NET = "37.91", "411.37"

    @pytest.fixture
    def full(self, admin, web, item, costs, spent, worked):
        """10 hours of 37.91 and an expense of 411.37 the client pays 500 for, so 790.47 is spent."""
        photos = {"name": "Photos", "billing": "cost", "price": "800"}
        budget = admin.make_budget([LINE, photos], project_id=str(web.id), client_sees="money")
        costs(admin, self.COST)
        worked(budget["lines"][0]["id"], 10, admin)
        expense = spent(budget, self.NET, budget["lines"][1]["id"], billed=500, show_client=True, person=admin.user)
        budget["expense"] = f"expenses/{expense.id}/"
        profit = admin.ok("get", f"budgets/{budget['id']}/profit/")["total"]
        assert (profit["people_cost"], profit["cost"]) == ("379.10", "790.47")
        # The cost of an hour, of all of them, and what's left after it
        budget["cost"] = [self.COST, "379.10", "790.47", profit["profit"]]
        return budget

    def _walk(self, someone, budget, item):
        base = f"budgets/{budget['id']}/"
        pages = [
            *_pages(budget, item),
            *(f"{base}profit/", f"{base}finish/", "person-costs/", budget["expense"], f"{budget['expense']}receipt/"),
            *("budgets/?with_profit=true", "dashboards/chart/?measure=worth", "rate-cards/", f"{base}suggestions/"),
        ]
        return {page: someone.call("get", page) for page in pages}

    def _found(self, answers, secrets):
        return [
            (page, secret)
            for page, answer in answers.items()
            for secret in secrets
            if secret in answer.content.decode()
        ]

    def test_someone_who_sees_all_finds_them(self, admin, full, item):
        """Else the tests below would pass without looking anywhere."""
        found = {secret for _, secret in self._found(self._walk(admin, full, item), [*full["cost"], self.NET])}
        assert found == {*full["cost"], self.NET}

    def test_someone_without_money(self, full, item, web, person):
        answers = self._walk(person(projects=[web]), full, item)
        assert not self._found(answers, [*full["cost"], self.NET])
        assert answers[full["expense"]].status_code == 404

    def test_the_owner_sees_the_expense_and_not_the_cost(self, admin, full, item, web, person):
        mia = person(money="own", projects=[web])
        admin.ok("patch", f"budgets/{full['id']}/", {"owner_id": str(mia.user.id)})
        answers = self._walk(mia, full, item)
        assert not self._found(answers, full["cost"])
        assert answers[full["expense"]].data["net_amount"] == self.NET
        assert answers[f"budgets/{full['id']}/profit/"].status_code == 403

    def test_the_owner_of_another_budget(self, full, item, web, person):
        mia = person(money="own", projects=[web])
        mia.make_budget([LINE], project_id=str(web.id))
        assert not self._found(self._walk(mia, full, item), [*full["cost"], self.NET])

    def test_a_guest(self, full, item, web, person):
        answers = self._walk(person(role=5, projects=[web]), full, item)
        assert not self._found(answers, [*full["cost"], self.NET])
        for page in ("budgets/", "expenses/", "person-costs/", full["expense"]):
            assert answers[page].status_code == 403, page

    def test_a_client(self, full, bakery):
        user = UserFactory(first_name="Cleo")
        joined = {"invited_at": timezone.now(), "joined_at": timezone.now(), "handles_invoices": True}
        ClientContact.objects.create(company=bakery, email=user.email, user=user, **joined)
        cleo = Person(user, base="/api/portal/northside")
        base = f"budgets/{full['id']}/"
        answers = {page: cleo.call("get", page) for page in ("", "budgets/", base, f"{base}time/", "items/")}
        assert {answer.status_code for answer in answers.values()} == {200}
        assert not self._found(answers, [*full["cost"], self.NET])
        # The pages of the team stay closed
        cleo.base = "/api/workspaces/northside"
        for page in ("expenses/", full["expense"], f"{base}profit/", "person-costs/"):
            assert cleo.call("get", page).status_code == 403, page

    def test_another_workspace(self, full, southside):
        base = f"budgets/{full['id']}/"
        for page in (f"{base}profit/", f"{base}finish/", full["expense"], f"{full['expense']}receipt/"):
            assert southside.call("get", page).status_code == 404, page
        southside.base = "/api/workspaces/northside"
        for page in ("expenses/", full["expense"], f"{base}profit/", "person-costs/"):
            assert southside.call("get", page).status_code == 403, page
