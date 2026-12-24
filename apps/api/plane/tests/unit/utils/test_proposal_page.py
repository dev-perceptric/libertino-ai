# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""What a client reads of a proposal, down to the last cent."""

import json
from datetime import date
from decimal import Decimal
from uuid import uuid4

import pytest
from django.utils import timezone

from plane.db.models import (
    Budget,
    BudgetSection,
    ClientContact,
    Deal,
    FileAsset,
    KindOfWork,
    Proposal,
    Service,
    TaxRate,
)
from plane.tests.deals import AS_THEY_COME, FIXED, HOURS, offer
from plane.tests.factories import UserFactory, WorkspaceMemberFactory
from plane.utils.client_page_html import clean_for_client
from plane.utils.deal_value import deal_value
from plane.utils.proposal_page import build_content, missing_things, price_data, standard_parts
from plane.utils.proposal_snapshot import take

pytestmark = [pytest.mark.unit, pytest.mark.django_db]

TODAY = date(2026, 12, 22)
THREE = [{"name": f"Part {number}", "quantity": "2.5", "price": "33.33"} for number in (1, 2, 3)]
YEN = [{**line, "price": "3333"} for line in THREE]
RETAINER = {"kind": "retainer", "months": 12}
FEE = {"name": "Care", "quantity": "30", "price": "100"}
ODD_FEE = {"name": "Care", "quantity": "12.5", "price": "98.76"}


def fresh(deal):
    return Deal.objects.select_related("budget__client__workspace", "client__workspace").get(pk=deal.pk)


def tax_rate(deal, percent, name="VAT 21%", note=""):
    TaxRate.objects.create(workspace=deal.workspace, name=name, percent=percent, note=note, is_default=True)


def price_of(deal, shows="lines", shows_hours=False, shows_not_billed=False):
    deal = fresh(deal)
    return price_data(
        take(deal),
        deal.budget,
        **{"shows": shows, "shows_hours": shows_hours, "shows_not_billed": shows_not_billed},
        client=deal.client,
        months=deal.months,
    )


def draft(deal, **fields):
    fields = {"title": deal.name, "language": "en", "parts": standard_parts(), **fields}
    return Proposal.objects.create(workspace=deal.workspace, deal=deal, version=1, **fields)


def page_of(deal, **fields):
    deal = fresh(deal)
    proposal = draft(deal, **fields)
    return build_content(proposal, take(deal))


def part_of(content, name):
    return next(part for part in content["parts"] if part["id"] == name)


def lines_of(price):
    return [line for section in price["sections"] for line in section["lines"]]


# Every row of the plan: lines, the deal, the tax rate, then the amounts, the subtotal, the tax and the total
NUMBERS = {
    "A": ([HOURS, FIXED], {}, "21", ["4000.00", "6000.00"], "10000.00", "2100.00", "12100.00"),
    "B": (THREE, {}, "21", ["83.33"] * 3, "249.99", "52.50", "302.49"),
    "C": (
        [
            {**FIXED, "quantity": "3", "price": "33.33", "discount": "10"},
            {**FIXED, "price": "250", "discount": "12.5"},
        ],
        *({}, "19", ["89.99", "218.75"], "308.74", "58.66", "367.40"),
    ),
    "D": (YEN, {"currency": "JPY"}, "10", ["8333"] * 3, "24999", "2500", "27499"),
    "E": ([ODD_FEE], RETAINER, "21", ["1234.50"], "1234.50", "259.25", "1493.75"),
    "F": ([FEE], RETAINER, None, ["3000.00"], "3000.00", None, "3000.00"),
    "I": ([AS_THEY_COME, FIXED], {}, "21", [None, "6000.00"], "6000.00", "1260.00", "7260.00"),
    "J": ([AS_THEY_COME], {}, "21", [None], None, None, None),
    "N": ([HOURS, {**FIXED, "price": "999.99"}], {}, "8.875", ["4000.00", "999.99"], "4999.99", "443.75", "5443.74"),
}


class TestTheNumbers:
    @pytest.mark.parametrize("name", NUMBERS)
    def test_the_examples(self, name):
        lines, fields, percent, amounts, subtotal, tax, total = NUMBERS[name]
        deal = offer(*lines, **fields)
        if percent:
            tax_rate(deal, percent)
        price = price_of(deal)
        assert [line["total"] for line in lines_of(price)] == amounts
        assert (price["subtotal"], price["tax"] and price["tax"]["amount"], price["total"]) == (subtotal, tax, total)
        assert price["per"] == ("month" if fields.get("kind") else None)
        assert price["currency"] == fields.get("currency", "USD")
        # The deal says the same
        value = deal_value(fresh(deal), TODAY)
        assert subtotal == (None if value.amount is None else str(value.amount))

    def test_a_year_is_twelve_invoices(self):
        deal = offer(ODD_FEE, **RETAINER)
        tax_rate(deal, "21")
        assert price_of(deal)["in_all"] == {"subtotal": "14814.00", "tax": "3111.00", "total": "17925.00"}

    def test_a_year_without_tax(self):
        assert price_of(offer(FEE, **RETAINER))["in_all"] == {
            **{"subtotal": "36000.00", "tax": None, "total": "36000.00"}
        }

    def test_example_g_an_open_end(self):
        price = price_of(offer(FEE, kind="retainer"))
        assert (price["subtotal"], price["per"], price["months"], price["in_all"]) == ("3000.00", "month", None, None)

    def test_example_h_no_tax_with_a_note(self):
        deal = offer(HOURS, FIXED)
        tax_rate(deal, "0", name="No tax", note="VAT reverse charged")
        price = price_of(deal)
        assert price["tax"] == {"name": "No tax", "percent": "0", "note": "VAT reverse charged", "amount": "0.00"}
        assert (price["subtotal"], price["total"]) == ("10000.00", "10000.00")

    @pytest.mark.parametrize("shows", ["lines", "sections"])
    def test_example_k_sections(self, shows):
        deal = offer(*({**line, "section": "Design"} for line in THREE[:2]), THREE[2])
        tax_rate(deal, "21")
        price = price_of(deal, shows=shows)
        assert [(section["name"], section["total"]) for section in price["sections"]] == [
            *(("", "83.33"), ("Design", "166.66"))
        ]
        assert ["lines" in section for section in price["sections"]] == [shows == "lines"] * 2
        assert (price["subtotal"], price["tax"]["amount"], price["total"]) == ("249.99", "52.50", "302.49")

    def test_open_hours_come_on_top(self):
        for deal in (offer(AS_THEY_COME, FIXED), offer(AS_THEY_COME)):
            assert price_of(deal)["open_hours"] == [
                {"name": "Copywriting", "unit": "hour", "price": "100.00", "is_extra": False}
            ]

    def test_the_clients_own_rate(self):
        deal = offer(HOURS, FIXED)
        tax_rate(deal, "21")
        own = TaxRate.objects.create(workspace=deal.workspace, name="VAT 9%", percent="9")
        type(deal.client).objects.update(tax_rate=own)
        assert price_of(deal)["tax"] == {"name": "VAT 9%", "percent": "9", "note": "", "amount": "900.00"}


def shown(basis, total, detail=None):
    return {"basis": basis, "total": total, "detail": detail}


def detail(quantity, unit, price, discount="0"):
    return {"quantity": quantity, "unit": unit, "price": price, "discount": discount}


HOURLY = detail("40", "hour", "100.00")
BY_THE_HOUR = detail(None, "hour", "100.00")
PAGES = {**FIXED, "quantity": "3", "price": "2000", "planned_minutes": 1800}
OFF_AND_ON = [
    (HOURS, {}, shown("hours", "4000.00"), shown("hours", "4000.00", HOURLY)),
    ({**HOURS, "has_ceiling": True}, {}, shown("up_to", "4000.00"), shown("up_to", "4000.00", HOURLY)),
    (
        *({"name": "Design", "quantity": "5", "unit": "day", "price": "800"}, {}),
        *(shown("hours", "4000.00"), shown("hours", "4000.00", detail("5", "day", "800.00"))),
    ),
    (PAGES, {}, *([shown("fixed", "6000.00", detail("3", "piece", "2000.00"))] * 2)),
    (FIXED, {}, *([shown("fixed", "6000.00")] * 2)),
    ({**FIXED, "discount": "12.5"}, {}, *([shown("fixed", "5250.00", detail("1", "piece", "6000.00", "12.5"))] * 2)),
    ({**FIXED, "billing": "cost"}, {}, *([shown("estimate", "6000.00")] * 2)),
    (AS_THEY_COME, {}, *([shown("hours", None, BY_THE_HOUR)] * 2)),
    (
        *(ODD_FEE, RETAINER),
        *(shown("fixed", "1234.50"), shown("fixed", "1234.50", detail("12.5", "hour", "98.76"))),
    ),
]


class TestALine:
    @pytest.mark.parametrize(("line", "fields", "off", "on"), OFF_AND_ON)
    def test_what_it_shows(self, line, fields, off, on):
        deal = offer(line, **fields)
        for shows_hours, expected in ((False, off), (True, on)):
            assert lines_of(price_of(deal, shows_hours=shows_hours)) == [{"name": line["name"], **expected}]

    def test_hours_off_hides_the_rate_too(self):
        price = json.dumps(price_of(offer({**HOURS, "discount": "10"}, {**HOURS, "unit": "day", "quantity": "5"})))
        for hidden in ('"100.00"', '"90.00"', '"40"', '"5"', "3600.00.", "discount"):
            assert hidden not in price
        assert '"3600.00"' in price

    def test_extra_hours_of_a_retainer_say_their_price(self):
        deal = offer({**ODD_FEE, "extra": "billed"}, {**FEE, "extra": "from_next"}, **RETAINER)
        for shows_hours in (False, True):
            price = price_of(deal, shows_hours=shows_hours)
            assert price["open_hours"] == [{"name": "Care", "unit": "hour", "price": "98.76", "is_extra": True}]
            assert price["subtotal"] == "4234.50"

    def test_a_price_after_the_discount(self):
        [hours] = price_of(offer({**AS_THEY_COME, "discount": "12.5"}))["open_hours"]
        assert hours["price"] == "87.50"

    def test_not_billed_is_left_out_unless_its_shown(self):
        deal = offer(HOURS, {"name": "Our own meetings", "billing": "not_billed", "quantity": "10"})
        assert [line["name"] for line in lines_of(price_of(deal))] == ["Design"]
        both = price_of(deal, shows_not_billed=True)
        assert lines_of(both)[1] == {"name": "Our own meetings", "basis": "included", "total": None, "detail": None}
        assert both["subtotal"] == "4000.00"
        # Without anything else there's no price at all, also when it's shown
        only = offer({"name": "Our own meetings", "billing": "not_billed", "quantity": "10"})
        assert price_of(only, shows_not_billed=True)["subtotal"] is None

    def test_a_line_that_stopped(self):
        stopped = {**FIXED, "closed_at": timezone.now()}
        assert price_of(offer(HOURS, stopped))["subtotal"] == "10000.00"
        assert [line["name"] for line in lines_of(price_of(offer(FEE, stopped, **RETAINER)))] == ["Care"]

    def test_no_price_yet(self):
        assert lines_of(price_of(offer({"name": "Design", "quantity": "40"}), shows_hours=True)) == [
            {"name": "Design", "basis": "hours", "total": None, "detail": None}
        ]


def test_one_total_leaves_out_lines_and_sections():
    price = price_of(offer({**HOURS, "section": "Design"}, AS_THEY_COME), shows="total")
    assert "sections" not in price
    assert price["open_hours"] == [{"unit": "hour", "price": "100.00", "is_extra": False}]
    assert "Copywriting" not in json.dumps(price)


# Everything a client gets. Something new on this list is something new they read, so think before adding it
FIELDS = {
    *("number", "version", "title", "language", "valid_until", "client_name", "sent_by", "parts", "has_terms"),
    *("id", "html", "sections", "lines", "name", "text", "price"),
    *("shows", "currency", "per", "months", "open_hours", "subtotal", "tax", "total", "in_all"),
    *("basis", "detail", "quantity", "unit", "discount", "is_extra", "percent", "note", "amount"),
    *("starts_on", "ends_on"),
}


def keys_of(value):
    if isinstance(value, dict):
        return set(value) | {key for inner in value.values() for key in keys_of(inner)}
    return {key for inner in value for key in keys_of(inner)} if isinstance(value, list) else set()


def test_only_these_fields_leave_the_server():
    deal = offer(
        {**FEE, "text": "Two rounds", "section": "Design", "extra": "billed"},
        {**FIXED, "planned_minutes": 98760},
        AS_THEY_COME,
        {"name": "Secret meetings", "billing": "not_billed", "quantity": "10"},
        **{**RETAINER, "name": "SECRET deal", "rough_value": "77777", "source": "SECRET source"},
    )
    tax_rate(deal, "21")
    owner = UserFactory(email="secret@northside.test", first_name="Tess", last_name="Hill")
    kind = KindOfWork.objects.create(workspace=deal.workspace, name="SECRET kind", price="66666")
    Service.objects.update(kind=kind, unused_lasts=3, unused="roll_over_for")
    BudgetSection.objects.update(text="For both sites")
    Budget.objects.update(note="SECRET note", po_number="SECRET po", name="SECRET budget", owner=owner)
    Deal.objects.update(owner=owner, lost_note="SECRET lost", chance=87)
    content = page_of(
        *(deal,),
        **{"title": "Care for your website", "shows_hours": True, "message": "SECRET message"},
        **{"starts_on": date(2027, 2, 1), "ends_on": date(2027, 4, 30), "valid_until": date(2027, 1, 21)},
        parts=[{**part, "html": "<p>Hi Cleo</p>"} for part in standard_parts()],
    )
    page = json.dumps(content)
    assert keys_of(content) == FIELDS
    for secret in ("SECRET", "Secret", "secret", "98760", "1646", "77777", "66666", "87", "roll_over"):
        assert secret not in page
    for told in ("Two rounds", "For both sites", "Tess Hill", "Riverside Coffee"):
        assert told in page
    ids = [str(row.pk) for model in (Deal, Budget, Service, BudgetSection, KindOfWork) for row in model.objects.all()]
    assert not [found for found in ids if found in page]


class TestTheParts:
    def test_whats_included(self):
        deal = offer({**HOURS, "text": "Two rounds", "section": "Design"}, {"name": "Us", "billing": "not_billed"})
        BudgetSection.objects.update(text="Everything people see")
        part = part_of(page_of(deal, price_shows="total"), "included")
        line = {"name": "Design", "text": "Two rounds"}
        assert part["sections"] == [{"name": "Design", "text": "Everything people see", "lines": [line]}]

    @pytest.mark.parametrize(
        ("kind", "fields", "expected"),
        [
            ({}, {}, None),
            ({}, {"starts_on": date(2027, 2, 1)}, ("2027-02-01", None, None)),
            ({}, {"ends_on": date(2027, 4, 30)}, (None, "2027-04-30", None)),
            (RETAINER, {}, (None, None, 12)),
            ({"kind": "retainer"}, {}, None),
        ],
    )
    def test_dates(self, kind, fields, expected):
        """Of the proposal itself. The budget has none before the win."""
        content = page_of(offer(HOURS, **kind), **fields)
        if expected is None:
            assert "dates" not in [part["id"] for part in content["parts"]]
        else:
            part = part_of(content, "dates")
            assert (part["starts_on"], part["ends_on"], part["months"]) == expected

    def test_dates_with_only_a_text(self):
        parts = [{**part, "html": "<p>In spring</p>" if part["id"] == "dates" else ""} for part in standard_parts()]
        assert part_of(page_of(offer(HOURS), parts=parts), "dates")["html"] == "<p>In spring</p>"

    def test_hidden_parts_are_left_out_and_the_order_is_kept(self):
        parts = [{**part, "html": f"<p>{part['id']}</p>"} for part in reversed(standard_parts())]
        parts[-1]["is_hidden"] = True
        parts[2]["title"] = "What it costs"
        content = page_of(offer(HOURS), parts=parts)
        assert [(part["id"], part["title"]) for part in content["parts"]] == [
            *(("terms", ""), ("dates", ""), ("price", "What it costs"), ("included", ""))
        ]
        assert "is_hidden" not in json.dumps(content)

    def test_a_part_with_nothing_in_it(self):
        """A heading without a word below it says nothing."""
        parts = [{**part, "html": "<p> </p>"} for part in standard_parts()]
        content = page_of(offer(HOURS), parts=parts)
        assert [part["id"] for part in content["parts"]] == ["included", "price"]
        assert content["has_terms"] is False

    def test_pasted_text_is_cleaned(self, settings):
        settings.WEB_URL = "https://app.libertino.test"
        deal = offer(HOURS)
        tess = UserFactory(first_name="Tess", last_name="Hill")
        WorkspaceMemberFactory(workspace=deal.workspace, member=tess)
        picture = FileAsset.objects.create(workspace=deal.workspace, asset="x.png", is_uploaded=True, size=1)
        slug = deal.workspace.slug
        html = (
            f'<p>Ask <mention-component entity_name="user_mention" entity_identifier="{tess.id}"></mention-component> '
            f'about <a href="/{slug}/browse/WEB-9/">the homepage</a><!-- margin 40% --></p>'
            f'<p><a href="https://app.libertino.test/portal/{slug}/">Portal</a> '
            '<a href="https://riverside.test/">Yours</a></p>'
            f'<img src="https://elsewhere.test/pixel.png"><image-component src="{picture.id}"></image-component>'
        )
        parts = [{**part, "html": html if part["id"] == "terms" else ""} for part in standard_parts()]
        content = page_of(deal, parts=parts)
        cleaned = part_of(content, "terms")["html"]
        assert cleaned.startswith("<p>Ask @Tess Hill about the homepage</p><p>Portal <a ")
        assert 'href="https://riverside.test/"' in cleaned
        for gone in ("margin", "WEB-9", "img", "image-component", str(picture.id), str(tess.id), "libertino"):
            assert gone not in cleaned
        assert content["has_terms"] is True

    def test_only_pictures_that_were_named_stay(self):
        workspace, ids = offer(HOURS).workspace, [str(uuid4()), str(uuid4())]
        html = "".join(f'<image-component src="{picture_id}"></image-component>' for picture_id in ids)
        kept = clean_for_client(html, workspace_id=workspace.id, picture_ids={ids[0]})
        assert (ids[0] in kept, ids[1] in kept) == (True, False)


class TestWhatsMissing:
    def codes(self, deal, **fields):
        deal = fresh(deal)
        proposal = Proposal(workspace=deal.workspace, deal=deal, **{"title": "New website", **fields})
        return missing_things(proposal, take(deal))

    def test_nothing(self):
        deal = offer(HOURS, {**FIXED, "price": "0"}, {"name": "Us", "billing": "not_billed"})
        ClientContact.objects.create(company=deal.client, email="cleo@riverside.test")
        assert self.codes(deal) == []

    def test_a_title_a_price_and_someone_who_can_say_yes(self):
        deal = offer({"name": "Us", "billing": "not_billed"})
        ClientContact.objects.create(company=deal.client, email="ben@riverside.test", can_approve=False)
        codes = [{"code": code, "names": []} for code in ("title", "price", "approver")]
        assert self.codes(deal, title=" ") == codes
        ClientContact.objects.all().delete()
        assert self.codes(deal, title=" ")[-1] == {"code": "contact", "names": []}

    def test_a_line_without_a_price(self):
        deal = offer(HOURS, {"name": "Copywriting", "quantity": "10"}, {"name": "Hosting", "billing": "fixed"})
        ClientContact.objects.create(company=deal.client, email="cleo@riverside.test")
        assert self.codes(deal) == [{"code": "line_price", "names": ["Copywriting", "Hosting"]}]
        type(deal.client).objects.update(hourly_rate=Decimal(90))
        assert self.codes(deal) == [{"code": "line_price", "names": ["Hosting"]}]

    def test_a_deal_that_ended_and_a_client_who_left(self):
        deal = offer(HOURS)
        ClientContact.objects.create(company=deal.client, email="cleo@riverside.test")
        Deal.objects.update(stage=deal.workspace.deal_stages.get(kind="lost"))
        type(deal.client).objects.update(archived_at=timezone.now())
        assert [thing["code"] for thing in self.codes(deal)] == ["deal_closed", "client_archived"]
