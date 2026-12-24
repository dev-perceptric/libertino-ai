# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Which reports can be made, and what a dashboard changes about them."""

from uuid import uuid4

import pytest

from plane.tests.contract.app.report_fixtures import *  # noqa: F403
from plane.tests.contract.app.report_fixtures import TODAY, make_company, make_project_in, make_workspace
from plane.tests.factories import UserFactory
from plane.utils.reporting.catalog import SOURCES, charts_for
from plane.utils.reporting.definition import clean_definition, with_page
from plane.utils.reporting.periods import ReportError
from plane.utils.reporting.query import Reader

pytestmark = [pytest.mark.contract, pytest.mark.django_db]

HOURS = {
    "source": "hours",
    "date": "date",
    "period": {"key": "this_month"},
    "filters": [],
    "groups": ["client", "month"],
    "columns": ["minutes", "billable_share"],
    "sort": {"column": "minutes", "descending": True},
    "chart": {"kind": "bars", "column": "minutes"},
}
NOW = {
    "source": "work_items",
    "date": "",
    "period": {},
    "filters": [],
    "groups": ["person"],
    "columns": ["open_count"],
    "sort": {},
    "chart": {"kind": "bars", "column": "open_count"},
}


@pytest.fixture
def reader(ws):
    return Reader(ws.owner, ws, TODAY, 1)


def _field(definition, reader, **kwargs):
    with pytest.raises(ReportError) as error:
        clean_definition(definition, reader, **kwargs)
    assert error.value.payload["error"].endswith(".")
    return error.value.payload["field"]


def _filter(field, op, value=None):
    return {"filters": [{"field": field, "op": op, "value": value}]}


def test_good_definitions_stay_as_they_are(reader):
    assert clean_definition(HOURS, reader) == HOURS
    assert clean_definition(NOW, reader) == NOW


def test_every_starting_point_can_be_made(reader):
    for source in SOURCES.values():
        assert source.starts
        for key, definition in source.starts:
            assert clean_definition(definition, reader) == definition, key


@pytest.mark.parametrize(
    "change,field",
    [
        ({"source": "invoices"}, "source"),
        ({"source": ["hours"]}, "source"),
        ({"groups": ["client", "person", "project", "month"]}, "groups"),
        ({"groups": ["client", "client"]}, "groups"),
        ({"groups": ["note"]}, "groups"),
        ({"groups": "client"}, "groups"),
        ({"groups": [{"a": 1}]}, "groups"),
        ({"columns": []}, "columns"),
        ({"columns": ["note"]}, "columns"),
        ({"columns": ["minutes", "minutes"]}, "columns"),
        ({"columns": ["profit"]}, "columns"),
        ({"columns": None}, "columns"),
        ({"sort": {"column": "entries"}}, "sort"),
        ({"sort": {"column": "minutes", "descending": "yes"}}, "sort"),
        ({"sort": "minutes"}, "sort"),
        ({"chart": {"kind": "line", "column": "minutes"}}, "chart"),
        ({"chart": {"kind": "donut", "column": "billable_share"}}, "chart"),
        ({"chart": {"kind": "stacked", "column": "billable_share"}}, "chart"),
        ({"chart": {"kind": "pie", "column": "minutes"}}, "chart"),
        ({"chart": {"kind": "bars", "column": "entries"}}, "chart"),
        ({"chart": {"kind": "bars"}}, "chart"),
        ({"period": {}}, "period"),
        ({"period": {"key": "someday"}}, "period"),
        ({"date": "due_date"}, "date"),
        (_filter("client", "contains", "x"), "filters"),
        (_filter("client", "is", str(uuid4())), "filters"),
        (_filter("client", "is", ["riverside"]), "filters"),
        (_filter("client", "is", []), "filters"),
        (_filter("client", "is", [{"id": 1}]), "filters"),
        (_filter("nothing", "is", ["x"]), "filters"),
        (_filter("priority", "is", ["huge"]), "filters"),
        (_filter("note", "contains", ""), "filters"),
        (_filter("note", "contains", ["x"]), "filters"),
        (_filter("date", "more", "soon"), "filters"),
        (_filter("minutes", "more", "60"), "filters"),
        (_filter("minutes", "more", True), "filters"),
        (_filter("minutes", "more", -1), "filters"),
        (_filter("is_billable", "is", "yes"), "filters"),
        ({"filters": [HOURS]}, "filters"),
        ({"filters": {"field": "client"}}, "filters"),
        ({"filters": _filter("is_billable", "is", True)["filters"] * 21}, "filters"),
        (_filter("label", "is", ["x"] * 51), "filters"),
    ],
)
def test_refuses(reader, change, field):
    assert _field({**HOURS, **change}, reader) == field


@pytest.mark.parametrize(
    "change,field",
    [
        # A date needs a period, and the other way around
        ({"date": "created_at"}, "period"),
        ({"period": {"key": "this_month"}}, "date"),
        # Split by month needs a date
        ({"groups": ["month"]}, "groups"),
        # Rows can't be sorted by something that has many values
        ({"groups": [], "columns": ["work_item", "label"], "chart": {}, "sort": {"column": "label"}}, "sort"),
    ],
)
def test_refuses_work_items(reader, change, field):
    assert _field({**NOW, **change}, reader) == field


@pytest.mark.parametrize("data", [None, [], "hours", 5])
def test_refuses_something_else_altogether(reader, data):
    assert _field(data, reader) == "source"


def test_what_is_left_out_gets_a_plain_value(reader):
    short = {"source": "hours", "period": {"key": "this_month", "x": 1}, "columns": ["minutes"], "groups": ["client"]}
    assert clean_definition(short, reader) == {
        **HOURS,
        "groups": ["client"],
        "columns": ["minutes"],
        "sort": {},
        "chart": {"kind": "table"},
    }


def test_ids_of_another_workspace_are_refused(reader, web, riverside, tess):
    other = make_workspace("other", UserFactory())
    theirs = make_project_in(other, "THEIRS")
    ours = {"client": riverside, "project": web, "person": tess}
    for field, record in ours.items():
        definition = {**HOURS, **_filter(field, "is", [str(record.id), None])}
        assert clean_definition(definition, reader) == definition
    for field, record in {
        "client": make_company(other, "Theirs", theirs),
        "project": theirs,
        "person": other.owner,
    }.items():
        assert _field({**HOURS, **_filter(field, "is", [str(record.id)])}, reader) == "filters"


def test_members_filter_by_what_they_see_only(ws, omar, web, shop, riverside, harbor):
    reader = Reader(omar, ws, TODAY, 1)
    for field, record in {"client": riverside, "project": web}.items():
        clean_definition({**HOURS, **_filter(field, "is", [str(record.id)])}, reader)
    for field, record in {"client": harbor, "project": shop}.items():
        assert _field({**HOURS, **_filter(field, "is", [str(record.id)])}, reader) == "filters"


def test_ids_someone_else_saved_are_kept(ws, omar, shop, harbor):
    """A member can change the rest of a report that filters on a project they can't see."""
    reader = Reader(omar, ws, TODAY, 1)
    saved = {**HOURS, **_filter("project", "is", [str(shop.id)])}
    changed = {**saved, "groups": ["person"]}
    assert clean_definition(changed, reader, kept=saved) == changed
    # Only the ids that were there
    assert _field({**HOURS, **_filter("client", "is", [str(harbor.id)])}, reader, kept=saved) == "filters"


@pytest.mark.parametrize(
    "source,groups,column,kinds",
    [
        ("hours", [], "minutes", {"table", "number"}),
        ("hours", ["client"], "minutes", {"table", "number", "bars", "donut"}),
        ("hours", ["client"], "billable_share", {"table", "number", "bars"}),
        ("hours", ["month"], "billable_share", {"table", "number", "bars", "line"}),
        ("hours", ["month", "client"], "minutes", {"table", "number", "bars", "line", "stacked"}),
        ("hours", ["client", "label"], "minutes", {"table", "number", "bars", "donut"}),
        ("work_items", ["label", "client"], "work_items", {"table", "number", "bars", "stacked"}),
        ("projects", [], "minutes", {"table", "number", "bars"}),
    ],
)
def test_only_charts_that_fit(source, groups, column, kinds):
    assert set(charts_for(SOURCES[source], groups, column)) == kinds


class TestOnADashboard:
    def test_the_page_brings_its_period_and_filters(self, web, tess):
        page = {
            "period": {"key": "last_month"},
            "client": [],
            "project": [str(web.id)],
            "person": [str(tess.id)],
            "compare": "previous",
        }
        definition, ignored = with_page({**HOURS, **_filter("is_billable", "is", True)}, page)
        assert definition["period"] == {"key": "last_month"}
        assert definition["filters"] == [
            {"field": "is_billable", "op": "is", "value": True},
            {"field": "project", "op": "is", "value": [str(web.id)]},
            {"field": "person", "op": "is", "value": [str(tess.id)]},
        ]
        assert ignored == []

    def test_a_page_without_choices_changes_nothing(self):
        assert with_page(HOURS, {}) == (HOURS, [])

    def test_says_what_it_ignores(self, tess):
        page = {"period": {"key": "last_month"}, "compare": "previous", "person": [str(tess.id)]}
        # As it is now
        definition, ignored = with_page(NOW, page)
        assert definition["period"] == {} and ignored == ["period", "compare"]
        # Nobody owns a client
        clients = dict(SOURCES["clients"].starts)["all_clients"]
        definition, ignored = with_page(clients, page)
        assert ignored == ["person"] and definition["filters"] == clients["filters"]
        # A chart about now in a report that has a period
        projects = dict(SOURCES["projects"].starts)["by_lead"]
        chart = {"kind": "bars", "column": "open_count"}
        assert with_page({**projects, "chart": chart}, page)[1] == ["period", "person", "compare"]
