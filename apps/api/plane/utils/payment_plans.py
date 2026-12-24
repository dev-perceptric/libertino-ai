# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Payment plans: a fixed price in parts, such as half at the start and half at the launch.

Each part waits for a date, a milestone or someone's click. Then there's a draft, and a person sends it. Whether a
part is billed and paid is worked out from the invoice line it's on, so nothing can disagree.

Whoever saves a plan holds its budget. Whoever bills a part holds the client, the budget and its lines, in that order.
"""

# Python imports
from collections import defaultdict
from collections.abc import Iterable, Sequence
from decimal import Decimal
from uuid import UUID

# Django imports
from django.db import transaction
from django.db.models import Exists, OuterRef, Q
from django.db.models.functions import Coalesce

# Module imports
from plane.db.models import (
    Billing,
    Budget,
    BudgetKind,
    BudgetState,
    ClientSees,
    Invoice,
    InvoiceLine,
    InvoiceState,
    Milestone,
    MilestoneState,
    PartTold,
    PartWhen,
    PaymentPlanPart,
    Service,
)
from plane.utils.activity import Change
from plane.utils.billing import who_answers_for_budget
from plane.utils.budget import ZERO, LineSums, decimals, round_money
from plane.utils.budget_history import about_line, record_changes
from plane.utils.budget_periods import day_name, today_in
from plane.utils.client_portal import closings
from plane.utils.exception_logger import log_exception
from plane.utils.invoice_sources import Claim, InvoiceSource, fixed_lines, has_price
from plane.utils.invoices import InvoiceConflict, InvoiceRefusal, PartDoesNotFit, Pick, make_draft, money_words
from plane.utils.milestones import visible_milestones
from plane.utils.modules import module_on
from plane.utils.notify import notify

MOST_PARTS = 24
WAITING, READY, DRAFTED, SENT, PAID = "waiting", "ready", "drafted", "sent", "paid"
ABOVE_ZERO = "Every part has to be above zero."
ORDINALS = ("first", "second", "third", "fourth", "fifth", "sixth", "seventh", "eighth", "ninth", "tenth")


class AlreadyDrafted(InvoiceConflict):
    """Someone was first with this part."""

    def __init__(self):
        super().__init__("already_drafted", "This part is on an invoice already.")


class DoesNotAddUp(InvoiceRefusal):
    """The price of a line changed, and the parts of its plan didn't."""

    def __init__(self, price, parts, currency):
        super().__init__(missing_text(price, price - parts, currency))
        self.price, self.parts = price, parts


# What the parts come to


def split_price(price: Decimal, shares: Sequence[Decimal] | int, currency) -> list[Decimal]:
    """The amount of each part. The last one takes what rounding leaves. A number of parts makes them equal."""
    if isinstance(shares, int):
        unit = Decimal(1).scaleb(-decimals(currency))
        parts = [price // (unit * shares) * unit] * shares
    else:
        parts = [round_money(price * share / 100, currency) for share in shares]
    return [*parts[:-1], price - sum(parts[:-1], ZERO)]


def price_to_split(service) -> Decimal | None:
    """What the parts have to add up to. None: this line can't have a plan now."""
    if service.billing != Billing.FIXED or service.budget.kind == BudgetKind.RETAINER:
        return None
    line = LineSums(service)
    return line.agreed if has_price(line) and line.agreed else None


def price_of(service) -> Decimal:
    """The same, and a line that can't have a plan is refused."""
    if service.billing != Billing.FIXED:
        raise InvoiceRefusal("Only a fixed price can have a payment plan.")
    if service.budget.kind == BudgetKind.RETAINER:
        raise InvoiceRefusal("This is a fee that comes back. Set up its invoices under Invoices.")
    price = price_to_split(service)
    if price is None:
        raise InvoiceRefusal("Fill in the price of this line first.")
    return price


def missing_text(price, difference, currency) -> str:
    """Why a plan doesn't add up. ``difference`` is below zero when it's too much."""
    parts, total = money_words(price - difference, currency), money_words(price, currency)
    what = "is missing" if difference > 0 else "is too much"
    return f"The parts add up to {parts}, and the price is {total}. {money_words(abs(difference), currency)} {what}."


# The parts as they are now


def with_invoices(parts):
    """The invoice line each part is on, and whether that one was credited to bill it again."""
    again = InvoiceLine.objects.filter(
        credits_line=OuterRef("line_now"), bill_again=True, invoice__sent_at__isnull=False
    )
    return (
        parts.annotate(line_now=Coalesce("invoice_line_id", "earlier_line_id"))
        .annotate(is_billed_again=Exists(again))
        .select_related("invoice_line__invoice", "earlier_line__invoice", "milestone")
    )


def plans_of(service_ids) -> dict[UUID, list[PaymentPlanPart]]:
    """The parts of each of these budget lines."""
    found = defaultdict(list)
    if service_ids:
        for part in with_invoices(PaymentPlanPart.objects.filter(service__in=service_ids)):
            found[part.service_id].append(part)
    return dict(found)


def invoice_of(part) -> Invoice | None:
    """The invoice a part is on, for parts from ``with_invoices``. While an invoice is put right, that's the new
    draft. Once that one is taken away, the old invoice counts again."""
    line = part.invoice_line or part.earlier_line
    return line.invoice if line and not part.is_billed_again else None


def milestone_of(part) -> Milestone | None:
    """What it waits for. A deleted one never comes."""
    milestone = part.milestone if part.when == PartWhen.MILESTONE else None
    return None if milestone is None or milestone.deleted_at else milestone


def is_due(part, today) -> bool:
    if part.when == PartWhen.DATE:
        return part.on is not None and part.on <= today
    milestone = milestone_of(part)
    return milestone is not None and milestone.state == MilestoneState.DONE


def part_state(part, today) -> str:
    """Where a part from ``with_invoices`` is: waiting, ready, drafted, sent or paid."""
    invoice = invoice_of(part)
    if invoice is None:
        return READY if is_due(part, today) else WAITING
    if not invoice.sent_at:
        return DRAFTED
    return PAID if invoice.state == InvoiceState.PAID else SENT


# What a proposal keeps


def kept_plans(budget, service_ids) -> dict[str, list[dict]]:
    """The plans of these lines as plain JSON, by the id of the line. All of them, also of a line that can't have one
    now. A milestone that's gone from the project of this budget is None, and its part still waits for one."""
    found = defaultdict(list)
    if service_ids:
        for part in PaymentPlanPart.objects.filter(service__in=service_ids).select_related("milestone"):
            milestone = milestone_of(part)
            is_there = milestone is not None and milestone.project_id == budget.project_id
            found[str(part.service_id)].append(
                {
                    "text": part.text,
                    "share": None if part.share is None else f"{part.share:.2f}",
                    "amount": f"{part.amount:.2f}",
                    "when": str(part.when),
                    "on": part.on.isoformat() if part.on else None,
                    "milestone_id": str(milestone.id) if is_there else None,
                }
            )
    return dict(found)


def put_plans_back(budget, wanted: list[tuple[Service, list[dict]]], *, by) -> None:
    """Make rows from ``kept_plans`` the plans of these lines again, word for word and to the cent.

    Nothing is worked out or refused: this is what a client agreed to, whatever the line became since. Only an open
    deal gets here, so no part is on an invoice. A plan that's the same already isn't touched. ``by`` is None when the
    client did it. The caller looked up the milestones.
    """
    now = kept_plans(budget, [service.id for service, _ in wanted])
    changed = [(service, now.get(str(service.id), []), rows) for service, rows in wanted]
    changed = [(service, old, rows) for service, old, rows in changed if old != rows]
    if not changed:
        return
    PaymentPlanPart.objects.filter(service__in=[service.id for service, *_ in changed]).delete(soft=False)
    changes, new = [], []
    for service, old, rows in changed:
        before, after = (_from_rows(service, some, by) for some in (old, rows))
        new += after
        changes.append(_plan_change(service, _in_words(before), _in_words(after)))
    # In one go, and without the person who's signed in: that can be the client
    PaymentPlanPart.objects.bulk_create(new)
    record_changes(budget, changes, actor=by)


def _from_rows(service, rows, by) -> list[PaymentPlanPart]:
    return [
        PaymentPlanPart(
            workspace_id=service.budget.workspace_id,
            service=service,
            sort_order=position,
            created_by=by,
            text=row["text"],
            share=None if row["share"] is None else Decimal(row["share"]),
            amount=Decimal(row["amount"]),
            when=row["when"],
            on=row["on"],
            milestone_id=row["milestone_id"],
        )
        for position, row in enumerate(rows, start=1)
    ]


# Saving one


def equal_parts(service, count) -> list[dict]:
    """So many parts of the same size, on top of what's on an invoice already."""
    billed = [part for part in plans_of([service.id]).get(service.id, ()) if invoice_of(part)]
    left = price_of(service) - sum((part.amount for part in billed), ZERO)
    amounts = split_price(left, count, service.budget.currency)
    kept = [{"id": part.id, "text": part.text} for part in billed]
    return kept + [
        {"text": f"Part {number}", "amount": amount, "when": PartWhen.CLICK}
        for number, amount in enumerate(amounts, start=len(billed) + 1)
    ]


def work_out(service, typed: list[dict]) -> tuple[Decimal, list[PaymentPlanPart]]:
    """The parts as they'd be saved, and what's missing to the price. A part that's on an invoice stays as it is.

    Each has a ``text``, a ``share`` or an ``amount``, and ``when`` with its ``on`` or ``milestone_id``. One that's
    there already has its ``id``.
    """
    price, currency = price_of(service), service.budget.currency
    current = plans_of([service.id]).get(service.id, [])
    known, given = {part.id: part for part in current}, {row["id"] for row in typed if row.get("id")}
    if given - known.keys():
        raise InvoiceRefusal("One of these parts isn't there anymore. Load the page again.", field="parts")
    for part in current:
        if part.id not in given:
            _check_stays(part, current)
    parts, exact = [], ZERO
    for position, row in enumerate(typed, start=1):
        part = known.get(row.get("id"))
        if part is not None and invoice_of(part):
            if any(
                name in row and row[name] not in (None, getattr(part, name)) for name in ("text", "share", "amount")
            ):
                _check_stays(part, current)
        else:
            part = part or PaymentPlanPart(service=service, workspace_id=service.budget.workspace_id)
            _fill(part, row, price, service.budget)
        parts.append(part)
        part.sort_order = position
        has_share = shown_share(part, price, currency) is not None
        exact += price * part.share / 100 if has_share else part.amount
    total = sum((part.amount for part in parts), ZERO)
    open_shares = [part for part in parts if part.share is not None and not _is_billed(part)]
    if exact == price and open_shares:
        # What rounding left goes on the last one
        open_shares[-1].amount += price - total
        total = price
    if any(part.amount <= 0 for part in parts):
        raise InvoiceRefusal(ABOVE_ZERO, field="parts")
    return price - total, parts


def _is_billed(part) -> bool:
    return not part._state.adding and invoice_of(part) is not None


def _check_stays(part, current) -> None:
    invoice = invoice_of(part)
    if invoice is None:
        return
    position = current.index(part)
    which = f"The {ORDINALS[position]} part" if position < len(ORDINALS) else f"Part {position + 1}"
    where = invoice.number if invoice.sent_at else "a draft invoice"
    raise InvoiceRefusal(f"{which} is on {where}, so it stays as it is.", field="parts")


def _fill(part, row, price, budget) -> None:
    before = (part.when, part.on, part.milestone_id, part.amount)
    part.text, part.when = row["text"], row.get("when") or PartWhen.CLICK
    part.share = row.get("share")
    if part.share is not None:
        part.amount = round_money(price * part.share / 100, budget.currency)
    else:
        part.amount = row["amount"]
        if part.amount != round_money(part.amount, budget.currency):
            raise InvoiceRefusal(f"{budget.currency} has no cents. Use a whole number.", field="amount")
    part.on = row.get("on") if part.when == PartWhen.DATE else None
    if part.when == PartWhen.DATE and part.on is None:
        raise InvoiceRefusal("Pick a date.", field="on")
    part.milestone = _milestone(row.get("milestone_id"), budget) if part.when == PartWhen.MILESTONE else None
    if part.told == PartTold.DOES_NOT_ADD_UP or before != (part.when, part.on, part.milestone_id, part.amount):
        # It's another agreement, so the job looks at it again
        part.told = ""


def _milestone(milestone_id, budget) -> Milestone:
    milestones = Milestone.objects.filter(project=budget.project_id, workspace=budget.workspace_id)
    milestone = milestones.filter(pk=milestone_id).first() if milestone_id and budget.project_id else None
    if milestone is None:
        raise InvoiceRefusal("Pick a milestone of this project.", field="milestone_id")
    return milestone


@transaction.atomic
def save_plan(service, parts: list[dict], *, by) -> None:
    """Make these the plan of a line, see ``work_out``. None at all takes the plan away. Hold the budget first."""
    current = plans_of([service.id]).get(service.id, [])
    before = _in_words(current)
    if parts:
        difference, new = work_out(service, parts)
        if difference:
            raise InvoiceRefusal(missing_text(price_of(service), difference, service.budget.currency), field="parts")
    else:
        new = []
        for part in current:
            _check_stays(part, current)
    kept = {part.id for part in new}
    PaymentPlanPart.objects.filter(service=service).exclude(id__in=kept).delete(soft=False)
    for part in new:
        part.share = shown_share(part, price_of(service), service.budget.currency)
        part.save(created_by_id=by.id if by and part._state.adding else None)
    after = _in_words(new)
    if before != after:
        record_changes(service.budget, [_plan_change(service, before, after)], actor=by)


def _plan_change(service, before: str, after: str) -> Change:
    about = about_line(service)
    return Change("line_payment_plan", {**about, "value": before}, {**about, "value": after}, is_money=True)


def plan_moved(line) -> None:
    """The plan of a line that went to another budget. A milestone of the project it left can't be waited for there."""
    parts = PaymentPlanPart.objects.filter(service=line, when=PartWhen.MILESTONE, milestone__isnull=False)
    if line.budget.project_id:
        parts = parts.exclude(milestone__project=line.budget.project_id)
    parts.update(when=PartWhen.CLICK, milestone=None, told="")


def _in_words(parts) -> str:
    return ", ".join(f"{part.text} {part.amount:.2f}" for part in parts)


def shown_share(part, price, currency) -> Decimal | None:
    """The percentage of a part. After a new price, half of the old one isn't half of the new one anymore."""
    if part.share is None:
        return None
    # The last part of a plan is off by what rounding left
    most = MOST_PARTS * Decimal(1).scaleb(-decimals(currency))
    return part.share if abs(price * part.share / 100 - part.amount) <= most else None


# Billing a part


class PlanParts(InvoiceSource):
    """The parts of payment plans. What's due is suggested, and the others can be billed early."""

    keys = ("plan_part",)

    def choices(self, work):
        found = []
        is_finished = work.budget.state == BudgetState.FINISHED
        for line in fixed_lines(work):
            if not work.ledger.has_plan(line):
                continue
            left = room = work.left(line)
            for part in work.ledger.plans[line.line.id]:
                if invoice_of(part) or part.amount > left:
                    continue
                # Once the work is done nothing else will come. A date was agreed for that day
                is_next = is_due(part, work.until) or (is_finished and part.when != PartWhen.DATE)
                is_next = is_next and part.amount <= room
                room -= part.amount if is_next else ZERO
                found.append(
                    {
                        **{"key": "plan_part", "part_id": part.id, "text": part.text, "minutes": 0},
                        **{"amount": part.amount, "is_suggested": is_next},
                    }
                )
        return found

    def claim(self, work, choice):
        parts = (
            (line, part)
            for line in fixed_lines(work)
            for part in work.ledger.plans.get(line.line.id, ())
            if part.id == choice["part_id"]
        )
        line, part = next(parts, (None, None))
        if part is None:
            raise PaymentPlanPart.DoesNotExist
        if invoice_of(part):
            raise AlreadyDrafted
        if not work.ledger.has_plan(line):
            total = sum(row.amount for row in work.ledger.plans[line.line.id])
            raise DoesNotAddUp(line.agreed, total, line.currency)
        text = f"{line.line.name}\n{part.text}"
        return [Claim(line.line, None, 0, part.amount, text=text, plan_part=part)]


def make_part_draft(part, *, by=None) -> Invoice:
    """Raises ``PartDoesNotFit`` when less is left of the line, and ``AlreadyDrafted`` when someone was first."""
    budget = part.service.budget
    return make_draft(budget.client, budget.currency, [Pick(budget, [{"key": "plan_part", "part_id": part.id}])], by=by)


# What happens by itself


def open_parts(workspace):
    """The parts in agreed budgets that were on no invoice yet."""
    parts = PaymentPlanPart.objects.filter(
        workspace=workspace,
        invoice_line__isnull=True,
        earlier_line__isnull=True,
        service__deleted_at__isnull=True,
        service__budget__deleted_at__isnull=True,
        service__budget__client__archived_at__isnull=True,
    )
    parts = parts.filter(service__budget__nothing_more_on__isnull=True)
    parts = parts.exclude(service__budget__state=BudgetState.PROPOSED).exclude(told=PartTold.BILLED)
    return parts.select_related("milestone", "service__budget__client", "service__budget__workspace")


def workspaces_with_plans():
    return PaymentPlanPart.objects.order_by().values("workspace_id")


def bill_due_parts(workspace, *, milestone_id=None) -> None:
    """Make a draft of each part whose day or milestone came. Each on its own, so one that fails stops no other."""
    today = today_in(workspace)
    done = Q(when=PartWhen.MILESTONE, milestone__state=MilestoneState.DONE, milestone__deleted_at__isnull=True)
    parts = open_parts(workspace)
    if milestone_id:
        parts = parts.filter(done, milestone=milestone_id)
    else:
        gone = Q(when=PartWhen.MILESTONE) & (Q(milestone__isnull=True) | Q(milestone__deleted_at__isnull=False))
        parts = parts.filter(Q(when=PartWhen.DATE, on__lte=today) | done | gone & Q(told=""))
    for part in parts.order_by("service__budget_id", "service_id", "sort_order"):
        try:
            if is_due(part, today):
                _bill(part)
            else:
                _tell_milestone_gone(part)
        except Exception as error:
            log_exception(error)


def _bill(part) -> None:
    budget = part.service.budget
    amount = money_words(part.amount, budget.currency)
    try:
        with transaction.atomic():
            draft = make_part_draft(part)
            ready = f"a draft of {amount} for {budget.name} is ready."
            milestone = milestone_of(part)
            _tell(
                *(part, "part_ready", {"budget": budget.name, **_money(part, amount=part.amount)}),
                f"A draft of {amount} for {budget.name} is ready",
                f"{milestone.name} is done, so {ready}" if milestone else f"It's {day_name(part.on)}, so {ready}",
                draft=draft,
            )
    except PartDoesNotFit as problem:
        # With nothing left someone billed all of it, and there's nothing to change
        if problem.left:
            _tell_does_not_fit(part, problem.left)
    except DoesNotAddUp as problem:
        _tell_does_not_add_up(part, problem)
    except InvoiceRefusal:
        # Someone was first
        pass


def _money(part, **amounts) -> dict:
    """Amounts of a message, which the app writes in the reader's language."""
    currency = part.service.budget.currency
    return {"currency": currency, **{name: str(round_money(amount, currency)) for name, amount in amounts.items()}}


def _tell_does_not_fit(part, left) -> None:
    budget = part.service.budget
    params = {"budget": budget.name, "part": part.text, **_money(part, amount=part.amount, left=left)}
    amount, left = money_words(part.amount, budget.currency), money_words(left, budget.currency)
    name = f"{budget.name}'s part '{part.text}'"
    _tell_once(
        *(part, PartTold.DOES_NOT_FIT, "part_does_not_fit"),
        params,
        f"{name} doesn't fit",
        f"{name} is {amount}, but only {left} is left to invoice. Change the plan, so the next draft fits.",
    )


def _tell_does_not_add_up(part, problem) -> None:
    """Once for the whole plan, also when more of its parts are due."""
    service, budget = part.service, part.service.budget
    waiting = PaymentPlanPart.objects.filter(service=service, invoice_line__isnull=True, earlier_line__isnull=True)
    with transaction.atomic():
        # Two at once take turns
        Service.objects.select_for_update(no_key=True, of=("self",)).get(pk=service.pk)
        if waiting.filter(told=PartTold.DOES_NOT_ADD_UP).exists():
            return
        waiting.exclude(told=PartTold.BILLED).update(told=PartTold.DOES_NOT_ADD_UP)
        _tell(
            *(part, "plan_does_not_add_up"),
            {
                **{"budget": budget.name, "line": service.name},
                **_money(part, parts=problem.parts, price=problem.price),
            },
            f"{budget.name}'s plan for '{service.name}' doesn't add up",
            f"{problem.detail['error']} Change the plan, so we can make the next draft.",
        )


def _tell_milestone_gone(part) -> None:
    budget = part.service.budget
    name = f"{budget.name}'s part '{part.text}'"
    _tell_once(
        *(part, PartTold.NO_MILESTONE, "part_waits"),
        {"budget": budget.name, "part": part.text},
        f"{name} waits for you",
        f"Its milestone was deleted. Make the draft of {name} yourself, or pick another moment in the plan.",
    )


def _tell_once(part, told, key, params, subject, body) -> None:
    with transaction.atomic():
        if PaymentPlanPart.objects.filter(pk=part.pk).exclude(told=told).update(told=told):
            _tell(part, key, params, subject, body)


def _tell(part, key, params, subject, body, draft=None) -> None:
    budget = part.service.budget
    page = f"invoices/{draft.id}/" if draft else f"budgets/{budget.id}/"
    notify(
        who_answers_for_budget(budget),
        workspace=budget.workspace,
        module="billing",
        record=draft or budget,
        text_key=f"payments.notify.{key}",
        params=params,
        url=f"/{budget.workspace.slug}/{page}",
        email={
            **{"subject": subject, "heading": subject, "body": body},
            "button": "Open the invoice" if draft else "Open the budget",
        },
    )


def on_milestone(event: dict) -> None:
    """A milestone is done, so what waited for it is ready. When this gets lost, the job finds it."""
    if (event["record_type"], event["verb"]) != (Milestone.RECORD_TYPE, "reached"):
        return
    milestone = Milestone.objects.select_related("workspace").filter(pk=event["record_id"]).first()
    if milestone and module_on(milestone.workspace.slug, "billing"):
        bill_due_parts(milestone.workspace, milestone_id=milestone.id)


# What the client reads


def visible_plans(companies, contacts, is_preview) -> list[dict]:
    """The plans of these clients, for who handles their invoices: once a part went out, or their budget shares money.

    They work with Billing off, as the invoices themselves do.
    """
    companies = {
        company.id: company
        for company in companies
        if is_preview or any(contact.handles_invoices and contact.company_id == company.id for contact in contacts)
    }
    budgets = (
        Budget.objects.filter(~closings(client_keeps_access=False), client__in=companies, kind=BudgetKind.ONE_OFF)
        .exclude(state=BudgetState.PROPOSED)
        .order_by("created_at", "id")
        .in_bulk()
    )
    rows = with_invoices(
        PaymentPlanPart.objects.filter(
            service__budget__in=budgets, service__billing=Billing.FIXED, service__deleted_at__isnull=True
        )
    ).select_related("service", "invoice_line__invoice", "earlier_line__invoice", "milestone")
    plans = defaultdict(list)
    for part in rows.order_by("service__sort_order", "service__created_at", "sort_order", "created_at"):
        plans[part.service.budget_id, part.service_id].append(part)
    names = _milestone_names(companies)
    found = []
    for budget_id, budget in budgets.items():
        for parts in (own for (key, _), own in plans.items() if key == budget_id):
            sent = {part.id: invoice for part in parts if (invoice := invoice_of(part)) and invoice.sent_at}
            if sent or budget.client_sees == ClientSees.MONEY:
                found.append(_client_plan(budget, companies[budget.client_id], parts, sent, names))
    return found


def _milestone_names(companies: Iterable) -> dict[UUID, str]:
    """Only the ones they can see. Another one shows as "later"."""
    return dict(visible_milestones(list(companies)).values_list("id", "name")) if companies else {}


def _client_plan(budget, client, parts, sent, names) -> dict:
    # A budget they don't see can have a name that's only for us. The one of the line is on their invoice
    is_hidden = budget.client_sees == ClientSees.NOTHING
    return {
        "budget_name": parts[0].service.name if is_hidden else budget.name,
        "client_name": client.name,
        "currency": budget.currency,
        "parts": [
            {
                "text": part.text,
                "amount": str(round_money(part.amount, budget.currency)),
                "when": str(part.when),
                "on": part.on.isoformat() if part.on else None,
                "milestone": names.get(part.milestone_id),
                "is_paid": part.id in sent and sent[part.id].state == InvoiceState.PAID,
                "invoice_id": str(sent[part.id].id) if part.id in sent else None,
            }
            for part in parts
        ],
    }
