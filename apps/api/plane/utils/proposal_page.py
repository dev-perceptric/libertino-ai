# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""What a client reads of a proposal, named field by field: on the page, in the PDF and in the preview.

Everything about the price comes from a snapshot of the services, so what's shown is what's sent, and what's sent is
what's billed. Notes, costs, planned hours and what the deal is worth never leave from here.
"""

# Python imports
from decimal import Decimal

# Third party imports
from bs4 import BeautifulSoup

# Module imports
from plane.db.models import (
    Billing,
    BudgetKind,
    ClientContact,
    ExtraHours,
    PriceShows,
    PriceUnit,
    Proposal,
    ProposalState,
    SentDocument,
    StageKind,
)
from plane.utils.billing import rate_for
from plane.utils.budget import LineSums, add_up, price_of
from plane.utils.client_page_html import clean_for_client
from plane.utils.client_portal import person_name
from plane.utils.deal_value import is_priced, money_text
from plane.utils.documents import document_style
from plane.utils.invoice_content import plain_number
from plane.utils.invoice_sums import tax_totals
from plane.utils.milestones import visible_milestones
from plane.utils.modules import module_on
from plane.utils.payment_plans import price_to_split
from plane.utils.portal_invoices import page_style
from plane.utils.proposal_snapshot import budget_of, lines_of, take

# In the order a new proposal has them
PARTS = ("intro", "included", "price", "dates", "terms")


def standard_parts() -> list[dict]:
    """Without a title a part has its standard name, in the language of the proposal."""
    return [{"id": part, "title": "", "html": "", "is_hidden": False} for part in PARTS]


def shown_state(proposal, today) -> str:
    """The state people read. After its last day a proposal has ended, and nobody has to do anything for that."""
    is_over = proposal.valid_until is not None and proposal.valid_until < today
    return "expired" if proposal.state == ProposalState.SENT and is_over else str(proposal.state)


# The price
def tax_of(client, subtotal, currency) -> dict | None:
    """The tax on this amount, the same as an invoice would have. The only place here that reads tax rates."""
    rate = None if subtotal is None else rate_for(client)
    if rate is None:
        return None
    [tax] = tax_totals([(rate, subtotal)], currency)
    return {"name": tax.name, "percent": plain_number(tax.percent), "note": tax.note, "amount": tax.amount}


def _basis(line, is_retainer) -> str:
    """How firm the amount of a line is."""
    if line.billing == Billing.NOT_BILLED:
        return "included"
    if line.billing == Billing.COST:
        return "estimate"
    if line.billing == Billing.FIXED or is_retainer:
        return "fixed"
    return "up_to" if line.has_ceiling else "hours"


def _detail(line, shows_hours) -> dict | None:
    """What an amount is made of. Hours stay out unless they're switched on, and so does what one costs."""
    if line.price is None or line.billing == Billing.NOT_BILLED:
        return None
    if line.unit == PriceUnit.PIECE:
        if line.quantity == 1 and not line.discount:
            return None
    elif line.quantity is not None and not shows_hours:
        return None
    return {
        "quantity": plain_number(line.quantity),
        "unit": str(line.unit),
        "price": money_text(line.price, line.budget.currency),
        "discount": plain_number(line.discount),
    }


def _open_hours(lines, is_retainer, with_names) -> list[dict]:
    """What's billed on top of the total: hours as they come, and extra hours of a retainer."""
    found = []
    for line in lines:
        if line.billing != Billing.HOURS or line.price is None:
            continue
        is_extra = is_retainer and line.extra == ExtraHours.BILLED
        if line.quantity is None or is_extra:
            row = {
                "unit": str(line.unit),
                "price": money_text(price_of(line), line.budget.currency),
                "is_extra": is_extra,
            }
            found.append({"name": line.name, **row} if with_names else row)
    return found


def _by_section(snapshot, lines) -> list[tuple[dict, list]]:
    """The lines under their section, in order. Lines without one come first."""
    groups = [({"id": None, "name": "", "text": ""}, []), *((section, []) for section in snapshot["sections"])]
    places = {section["id"]: found for section, found in groups}
    for line in lines:
        places.get(line.section_id and str(line.section_id), places[None]).append(line)
    return [(section, found) for section, found in groups if found]


def _client_lines(snapshot, budget, shows_not_billed) -> list:
    return [line for line in lines_of(snapshot, budget) if shows_not_billed or line.billing != Billing.NOT_BILLED]


def price_data(snapshot, budget, *, shows, shows_hours, shows_not_billed, client, months: int | None) -> dict:
    """The price, with amounts as text. Of a retainer they're one month."""
    then = budget_of(snapshot, budget)
    currency, is_retainer = then.currency, then.kind == BudgetKind.RETAINER
    lines = _client_lines(snapshot, budget, shows_not_billed)
    totals = {line.id: LineSums(line).total if is_priced(line) else None for line in lines}

    def total_of(some):
        return add_up(totals[line.id] for line in some)

    def money(amount):
        return money_text(amount, currency)

    def section_data(section, some):
        found = {"name": section["name"], "total": money(total_of(some))}
        if shows == PriceShows.LINES:
            found["lines"] = [
                {
                    "name": line.name,
                    "basis": _basis(line, is_retainer),
                    "detail": _detail(line, shows_hours),
                    "total": money(totals[line.id]),
                }
                for line in some
            ]
        return found

    subtotal = total_of(lines)
    tax = tax_of(client, subtotal, currency)
    amount = tax["amount"] if tax else Decimal(0)
    in_all = None
    if is_retainer and months and subtotal is not None:
        # Tax is rounded on every invoice, so a year of it is twelve times that of a month
        in_all = {
            "subtotal": money(subtotal * months),
            "tax": money(tax and amount * months),
            "total": money((subtotal + amount) * months),
        }
    price = {
        "shows": str(shows),
        "currency": currency,
        "per": "month" if is_retainer else None,
        "months": months if is_retainer else None,
        "open_hours": _open_hours(lines, is_retainer, with_names=shows != PriceShows.TOTAL),
        "subtotal": money(subtotal),
        "tax": tax and {**tax, "amount": money(amount)},
        "total": money(None if subtotal is None else subtotal + amount),
        "in_all": in_all,
    }
    if shows != PriceShows.TOTAL:
        price["sections"] = [section_data(*group) for group in _by_section(snapshot, lines)]
    return price


# What they pay when
def _plans(proposal, snapshot) -> list[tuple]:
    """Each line that has a payment plan, in the order of the page: the line, its parts and its price.

    With Billing off nobody can open a plan, so there are none. The same goes for a line that can't have one now.
    """
    budget, rows = proposal.deal.budget, {row["id"]: row["plan"] for row in snapshot["lines"] if row.get("plan")}
    if not rows or not module_on(proposal.workspace.slug, "billing"):
        return []
    lines = (line for _, some in _by_section(snapshot, lines_of(snapshot, budget)) for line in some)
    plans = ((line, rows[str(line.id)]) for line in lines if str(line.id) in rows)
    return [(line, parts, price) for line, parts in plans if (price := price_to_split(line)) is not None]


def _adds_up(parts, price) -> bool:
    return sum(Decimal(part["amount"]) for part in parts) == price


def plan_data(proposal, snapshot) -> list[dict]:
    """What's paid when, as the client reads it. A plan that doesn't add up stays out, and stops the sending."""
    plans = [(line, parts) for line, parts, price in _plans(proposal, snapshot) if _adds_up(parts, price)]
    wanted = {part["milestone_id"] for _, parts in plans for part in parts if part["milestone_id"]}
    names = {}
    if wanted:
        # Only the ones they can see: another name can be a note for us
        milestones = visible_milestones([proposal.deal.client_id]).filter(id__in=wanted)
        names = {str(pk): name for pk, name in milestones.values_list("id", "name")}
    currency, has_names = snapshot["budget"]["currency"], proposal.price_shows == PriceShows.LINES
    return [
        {
            **({"line": line.name} if has_names else {}),
            "text": part["text"],
            "amount": money_text(Decimal(part["amount"]), currency),
            "on": part["on"],
            "milestone": names.get(part["milestone_id"]),
        }
        for line, parts in plans
        for part in parts
    ]


# The page
def _has_text(html) -> bool:
    return bool(BeautifulSoup(html, "html.parser").get_text().strip())


def _day(value) -> str | None:
    return value.isoformat() if value else None


def _part_extras(proposal, snapshot) -> dict:
    """What a part holds besides its text, by its id. An empty one has nothing to say."""
    deal, months = proposal.deal, snapshot["deal"]["months"]
    lines = _client_lines(snapshot, deal.budget, proposal.shows_not_billed)
    included = [
        {
            "name": section["name"],
            "text": section["text"],
            "lines": [{"name": line.name, "text": line.text} for line in some],
        }
        for section, some in _by_section(snapshot, lines)
    ]
    price = price_data(
        snapshot,
        deal.budget,
        shows=proposal.price_shows,
        shows_hours=proposal.shows_hours,
        shows_not_billed=proposal.shows_not_billed,
        client=deal.client,
        months=months,
    )
    if plan := plan_data(proposal, snapshot):
        price["plan"] = plan
    dates = {"starts_on": _day(proposal.starts_on), "ends_on": _day(proposal.ends_on), "months": price["months"]}
    return {
        "included": {"sections": included} if included else {},
        "price": {"price": price},
        "dates": dates if any(dates.values()) else {},
    }


def build_content(proposal, snapshot) -> dict:
    """The page itself. When a proposal is sent, this is kept for good, and nothing else reads the budget."""
    deal, extras = proposal.deal, _part_extras(proposal, snapshot)
    parts = []
    for part in proposal.parts:
        extra = extras.get(part["id"], {})
        html = clean_for_client(part["html"], workspace_id=proposal.workspace_id)
        if part["is_hidden"] or not (extra or _has_text(html)):
            continue
        if part["id"] == "dates":
            extra = {"starts_on": None, "ends_on": None, "months": None, **extra}
        elif part["id"] == "included":
            extra = {"sections": [], **extra}
        parts.append({"id": part["id"], "title": part["title"], "html": html, **extra})
    return {
        "number": proposal.number,
        "version": proposal.version,
        "title": proposal.title,
        "language": proposal.language,
        "valid_until": _day(proposal.valid_until),
        "client_name": deal.client.name,
        # Of a draft it's who looks after the deal
        "sent_by": person_name(proposal.sent_by or deal.owner),
        "parts": parts,
        "has_terms": any(part["id"] == "terms" for part in parts),
    }


def proposal_style(proposal) -> dict:
    """The look of the day it was sent, as in its PDF."""
    look = None
    if proposal.sent_at:
        documents = SentDocument.objects.filter(record_type=Proposal.RECORD_TYPE, record_id=proposal.id)
        look = documents.order_by("version").values_list("style", flat=True).first()
    return page_style(look or document_style(proposal.workspace))


def client_page(proposal, today, *, reader=None) -> dict:
    """The page as this person reads it. What was sent is read back, and a draft follows its deal."""
    content = proposal.content or build_content(proposal, take(proposal.deal))
    answer = next(iter(proposal.answers.all()), None)
    return {
        "id": str(proposal.id),
        **content,
        "is_newer_than_link": False,
        "state": shown_state(proposal, today),
        "sent_at": proposal.sent_at,
        "style": proposal_style(proposal),
        "you": reader and reader.as_data(),
        "answer": answer and {"answer": str(answer.answer), "name": answer.name, "answered_at": answer.answered_at},
    }


def missing_things(proposal, snapshot) -> list[dict]:
    """What has to be there before it can go out, in the order people read it. A price of 0 is a price."""
    deal, client = proposal.deal, proposal.deal.client
    lines = _client_lines(snapshot, deal.budget, shows_not_billed=False)
    without = [line.name for line in lines if line.price is None]
    approves = set(ClientContact.objects.filter(company=client).values_list("can_approve", flat=True))
    misfits = [line.name for line, parts, price in _plans(proposal, snapshot) if not _adds_up(parts, price)]
    checks = [
        ("title", not proposal.title.strip(), []),
        ("price", len(without) == len(lines), []),
        ("line_price", 0 < len(without) < len(lines), without),
        ("plan", bool(misfits), misfits),
        ("contact", not approves, []),
        ("approver", approves == {False}, []),
        ("deal_closed", deal.stage.kind != StageKind.OPEN, []),
        ("client_archived", client.archived_at is not None, []),
    ]
    return [{"code": code, "names": names} for code, is_missing, names in checks if is_missing]
