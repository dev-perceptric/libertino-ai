# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""The services behind a proposal: kept when it's sent, and put back when the client says yes."""

import json
from datetime import timedelta
from decimal import Decimal

import pytest
from django.db import models, transaction
from django.utils import timezone

from plane.db.models import BudgetSection, ClientCompany, Deal, KindOfWork, RecordActivity, Service
from plane.tests.deals import AS_THEY_COME, FIXED, HOURS, TODAY, add_lines, offer
from plane.tests.factories import UserFactory
from plane.utils.budget import LineSums, add_up
from plane.utils.deal_value import deal_value
from plane.utils.proposal_snapshot import lines_of, restore, take

pytestmark = [pytest.mark.unit, pytest.mark.django_db]

# What a snapshot leaves out, and why: who and when, the budget it's in, and the counter for people who edit
NOT_KEPT = {"created_at", "updated_at", "created_by", "updated_by", "deleted_at", "budget", "version"}


def fresh(deal):
    return Deal.objects.select_related("budget__client__workspace", "client").get(pk=deal.pk)


def put_back(deal, snapshot, by=None):
    with transaction.atomic():
        return restore(Deal.objects.get(pk=deal.pk), snapshot, by=by)


def total_of(snapshot, deal):
    return str(add_up(LineSums(line, 0, 0, TODAY).total for line in lines_of(snapshot, fresh(deal).budget)))


def other_value(field, record):
    """Something that isn't what the field has now."""
    now = getattr(record, field.attname)
    if field.choices:
        return next(value for value, _ in field.choices if value and value != now)
    if isinstance(field, models.BooleanField):
        return not now
    if isinstance(field, models.DateTimeField):
        return (now or timezone.now()) + timedelta(days=1, microseconds=7)
    if isinstance(field, models.DecimalField):
        return (now or Decimal(0)) + Decimal("1.25")
    if isinstance(field, models.IntegerField):
        return (now or 0) + 3
    if isinstance(field, models.CharField):
        return f"{now}x"
    raise AssertionError(f"Say here what another {field.name} looks like, and check that it comes back.")


def columns(model):
    return [field for field in model._meta.concrete_fields if field.name not in {*NOT_KEPT, "id"}]


def test_every_column_comes_back():
    deal = offer({**HOURS, "section": "Design"})
    line, section = Service.objects.get(), BudgetSection.objects.get()
    kinds = [KindOfWork.objects.create(workspace=deal.workspace, name=name) for name in ("Design", "Build")]
    sections = [section, BudgetSection.objects.create(budget=deal.budget, name="Build", sort_order=2)]
    links = {"kind": kinds, "section": sections}

    def change_all():
        for record in (line, section):
            for field in columns(type(record)):
                if field.name in links:
                    first, second = links[field.name]
                    setattr(record, field.name, second if getattr(record, field.attname) == first.pk else first)
                else:
                    setattr(record, field.attname, other_value(field, record))
            record.save()

    def values():
        return [
            {field.name: getattr(record, field.attname) for field in columns(model)}
            for model in (Service, BudgetSection)
            for record in model.objects.order_by("created_at")
        ]

    change_all()
    before, snapshot = values(), json.loads(json.dumps(take(fresh(deal))))
    change_all()
    assert all(value != before[0][name] for name, value in values()[0].items())
    assert put_back(deal, snapshot)
    assert values() == before


def test_example_l():
    deal = offer(HOURS, {**FIXED, "price": "8000"})
    snapshot = take(fresh(deal))
    assert total_of(snapshot, deal) == "12000.00"
    design, homepage = deal.budget.services.all()
    Service.objects.filter(pk=design.pk).update(price="112.50")
    Service.objects.filter(pk=homepage.pk).update(price="9000")
    assert str(deal_value(fresh(deal), TODAY).amount) == "13500.00"
    replaced = put_back(deal, snapshot)
    assert str(deal_value(fresh(deal), TODAY).amount) == "12000.00"
    assert [line["price"] for line in replaced["lines"]] == ["112.50", "9000.00"]
    assert total_of(replaced, deal) == "13500.00"


def test_added_deleted_and_moved_lines():
    deal = offer({**HOURS, "section": "Design"}, {**FIXED, "section": "Build"}, AS_THEY_COME)
    first, second, third = deal.budget.services.all()
    design, build = deal.budget.sections.all()
    snapshot = take(fresh(deal))
    [added] = add_lines(deal.budget, [{**HOURS, "name": "Extra"}])
    fresh_section = BudgetSection.objects.create(budget=deal.budget, name="New", sort_order=0)
    first.delete()
    design.delete()
    Service.objects.filter(pk=second.pk).update(section=None, sort_order=9)
    Service.objects.filter(pk=third.pk).update(section=fresh_section, sort_order=1)
    replaced = put_back(deal, snapshot)
    lines = deal.budget.services.all()
    assert [(line.id, line.section_id, line.sort_order) for line in lines] == [
        (first.id, design.id, 1),
        (second.id, build.id, 2),
        (third.id, None, 3),
    ]
    assert [(section.id, section.name) for section in deal.budget.sections.all()] == [
        *((design.id, "Design"), (build.id, "Build"))
    ]
    assert Service.all_objects.get(pk=added.pk).deleted_at
    assert [line["name"] for line in replaced["lines"]] == ["Copywriting", "Extra", "Homepage"]
    # One that didn't change keeps its version, so nobody is told that someone else changed it
    assert [line.version for line in lines] == [2, 2, 2]


def test_what_was_cleaned_up_for_good_comes_back():
    """Deleted rows are removed for real after a while, and an offer can be open longer than that."""
    deal = offer({**HOURS, "section": "Design"})
    snapshot = take(fresh(deal))
    line_id, section_id = Service.objects.get().id, BudgetSection.objects.get().id
    Service.objects.get().delete(soft=False)
    BudgetSection.objects.get().delete(soft=False)
    assert put_back(deal, snapshot)["lines"] == []
    again = Service.objects.get()
    assert (again.id, again.section_id, again.price, again.version) == (line_id, section_id, Decimal("100.00"), 1)


def test_nothing_changed_returns_none():
    deal = offer({**HOURS, "section": "Design"}, FIXED)
    snapshot = json.loads(json.dumps(take(fresh(deal))))
    assert put_back(deal, snapshot) is None
    assert [line.version for line in Service.objects.all()] == [1, 1]
    assert not RecordActivity.objects.exists()


def test_a_merged_kind_of_work_does_not_block():
    deal = offer(HOURS)
    kind = KindOfWork.objects.create(workspace=deal.workspace, name="Design")
    Service.objects.update(kind=kind)
    snapshot = take(fresh(deal))
    kind.delete()
    Service.objects.update(price=1)
    assert put_back(deal, snapshot)
    line = Service.objects.get()
    assert (line.kind_id, line.price) == (None, Decimal("100.00"))


def test_the_clients_rate_is_pinned():
    deal = offer({"name": "Design", "quantity": "40"}, rate="100")
    snapshot = take(fresh(deal))
    assert (snapshot["lines"][0]["price"], total_of(snapshot, deal)) == ("100.00", "4000.00")
    assert Service.objects.get().price is None
    ClientCompany.objects.update(hourly_rate="125")
    assert str(deal_value(fresh(deal), TODAY).amount) == "5000.00"
    replaced = put_back(deal, snapshot)
    assert total_of(replaced, deal) == "5000.00"
    assert (Service.objects.get().price, str(deal_value(fresh(deal), TODAY).amount)) == (Decimal("100.00"), "4000.00")


def test_the_price_stays_also_when_the_rate_did():
    """Nothing the client accepted was changed back, and still a later rate may not change it."""
    deal = offer({"name": "Design", "quantity": "40"}, rate="100")
    assert put_back(deal, take(fresh(deal))) is None
    assert Service.objects.get().price == Decimal("100.00")


@pytest.mark.parametrize("change", [{"kind": "one_off", "every": ""}, {}])
def test_a_retainer_comes_back(change):
    deal = offer({**HOURS, "quantity": "30"}, kind="retainer", months=12)
    snapshot = take(fresh(deal))
    type(deal.budget).objects.update(**change, hours_per_day=6, currency="EUR")
    Deal.objects.update(months=None if change else 6)
    replaced = put_back(deal, snapshot)
    again = fresh(deal)
    budget = again.budget
    assert (budget.kind, budget.every, budget.currency, budget.hours_per_day) == ("retainer", "month", "USD", 8)
    assert (again.months, str(deal_value(again, TODAY).total)) == (12, "36000.00")
    assert (replaced["deal"]["months"], replaced["budget"]["currency"]) == (None if change else 6, "EUR")
    # The months are the deal's, so that's where they're written down
    rows = RecordActivity.objects.filter(record_type="deal").values_list("field", "new_value")
    assert dict(rows) == {**({"kind": "retainer"} if change else {}), "months": 12}


def test_the_budgets_history_says_it():
    by, deal = UserFactory(), offer(HOURS, FIXED, {**AS_THEY_COME, "section": "Words"})
    first, second, third = deal.budget.services.all()
    snapshot = take(fresh(deal))
    Service.objects.filter(pk=first.pk).update(price="112.50")
    Service.objects.filter(pk=third.pk).update(section=None)
    second.delete()
    [added] = add_lines(deal.budget, [{**HOURS, "name": "Extra"}])
    put_back(deal, snapshot, by=by)
    rows = RecordActivity.objects.all()
    assert {(row.record_id, row.actor_id) for row in rows} == {(deal.budget.id, by.id)}
    assert sorted((row.field, (row.new_value or row.old_value)["name"], row.new_value is None) for row in rows) == [
        ("line", "Extra", True),
        ("line", "Homepage", False),
        ("line_price", "Design", False),
        ("line_section", "Copywriting", False),
    ]
    assert next(row for row in rows if row.field == "line_price").is_money
    assert added.id


@pytest.mark.parametrize("kind", ["one_off", "retainer"])
def test_the_total_is_the_deals_value(kind):
    deal = offer(HOURS, {**FIXED, "closed_at": timezone.now()}, kind=kind)
    snapshot = take(fresh(deal))
    amount = str(deal_value(fresh(deal), TODAY).amount)
    assert total_of(snapshot, deal) == amount == {"one_off": "10000.00", "retainer": "4000.00"}[kind]
    # The one that stopped is still in there, so a yes keeps it
    assert len(snapshot["lines"]) == 2


def test_a_deal_of_someone_else_stays_as_it_is():
    """Ids in a snapshot only ever reach the lines of this budget."""
    deal, other = offer(HOURS), offer(HOURS)
    snapshot = take(fresh(deal))
    Service.objects.update(price="1")
    put_back(deal, snapshot)
    assert other.budget.services.get().price == Decimal("1.00")
