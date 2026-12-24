# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Reminders about invoices that are still open: on which day each goes out, and what keeps it from going.

They're planned when an invoice is sent. Whether one goes is decided right before, while nobody can record a payment
of this client, so a client never hears about an invoice that was paid before that minute.
"""

# Python imports
import re
import smtplib
from collections import defaultdict
from datetime import date, timedelta
from decimal import Decimal
from uuid import UUID
from zoneinfo import ZoneInfo

# Django imports
from django.conf import settings
from django.db.models import Exists, OuterRef
from django.utils import timezone

# Module imports
from plane.bgtasks.client_portal_task import _send
from plane.bgtasks.invoice_task import link_path
from plane.db.models import (
    ClientCompany,
    Holiday,
    Invoice,
    InvoiceKind,
    InvoiceReminder,
    InvoiceState,
    Payment,
    PaymentKind,
    PaymentPage,
    PaymentState,
    RecordActivity,
    ReminderPlan,
    ReminderReason,
    ReminderState,
)
from plane.utils.activity import record_activity
from plane.utils.billing import invoice_contacts, reply_address, who_answers_for
from plane.utils.budget import round_money
from plane.utils.budget_periods import day_name, today_in
from plane.utils.exception_logger import log_exception
from plane.utils.invoices import InvoiceConflict, money_words
from plane.utils.modules import module_on
from plane.utils.notify import notify
from plane.utils.payments import PAGE_IS_OPEN, money_lock, settled

# They go out between these hours, where the client is
MORNING, NOON = 9, 12
# Someone who opened a page to pay may be paying right now
PAYING_TAKES = timedelta(minutes=30)
# For each address, because everything about this client waits meanwhile
SECONDS_FOR_MAIL = 10
# An invoice that's late for longer isn't news anymore
LATE_IS_NEWS = 7
# A line about one invoice, with the address of its link. Matches "INV-2, $200.00: https://a.test/portal/us/invoice/x1";
# leaves "INV-2, $200.00" alone, and a text of their own.
# https://regex101.com/?flavor=python&regex=%5E%28%5CS%2B%2C%20%5B%5E%3A%5Cn%5D%2B%29%3A%20%5CS%2B%2Finvoice%2F%5CS%2B%24
KEPT_LINK = re.compile(r"^(\S+, [^:\n]+): \S+/invoice/\S+$")

STEPS = [
    {
        "days": -3,
        "subject": "Invoice {number} is due on {due}",
        "text": "A short note that invoice {number} for {left} is due on {due}. If you've already paid it, you don't "
        "need to do anything.",
    },
    {
        "days": 1,
        "subject": "Invoice {number} was due on {due}",
        "text": "Invoice {number} was due on {due}, and {left} is still open. Could you have a look? If something's "
        "not right, reply to this email.",
    },
    {
        "days": 7,
        "subject": "Invoice {number} is still open",
        "text": "Invoice {number} was due on {due}, and {left} is still open. Please pay it this week, or reply and "
        "tell us what's holding it up.",
    },
    {
        "days": 14,
        "subject": "Please pay invoice {number}",
        "text": "{left} of invoice {number} has been open since {due}. Please pay it in the next few days. If you "
        "can't, reply and tell us when we can expect it.",
    },
]
# Why someone can't send one now
WHY_NOT = {
    ReminderReason.PAID: "This invoice has been paid already.",
    ReminderReason.ON_ITS_WAY: "A payment is on its way. It can take a few days.",
    ReminderReason.CREDITED: "This invoice was credited, so there's nothing to pay.",
    ReminderReason.PAUSED: "Reminders are paused for this invoice. Turn them on again first.",
}


class MailIsDown(Exception):
    """No address got it."""


# On which day


def default_plan(workspace_id) -> ReminderPlan:
    """The plan of every client without their own. It's there from the first time someone needs it."""
    plan, _ = ReminderPlan.objects.get_or_create(
        workspace_id=workspace_id, is_default=True, defaults={"name": "Standard", "steps": STEPS}
    )
    return plan


def plan_of(client) -> ReminderPlan:
    return client.reminder_plan or default_plan(client.workspace_id)


def _days_off(workspace_id, first, last) -> set[date]:
    """Whole days off in the calendar everyone starts with."""
    days = Holiday.objects.filter(
        **{"calendar__workspace": workspace_id, "calendar__is_default": True, "calendar__deleted_at": None},
        **{"date__range": (first, last), "is_half_day": False, "is_removed": False},
    )
    return set(days.values_list("date", flat=True))


def _next_working(day, days_off) -> date:
    while day.weekday() > 4 or day in days_off:
        day += timedelta(days=1)
    return day


# No calendar has this many days off in a row
LOOK_AHEAD = timedelta(days=30)


def working_day(workspace_id, day: date) -> date:
    """That day, or the next one people work on."""
    return _next_working(day, _days_off(workspace_id, day, day + LOOK_AHEAD))


def planned_days(plan, *, sent_on, due_on, workspace_id) -> list[tuple[int, date]]:
    """How many days from the due date, and the working day it goes out. Left out: what's over once it's sent."""
    days = sorted(step["days"] for step in plan.steps)
    days = [step for step in days if due_on + timedelta(days=step) > sent_on]
    if not days:
        return []
    first, last = (due_on + timedelta(days=step) for step in (days[0], days[-1]))
    days_off, found = _days_off(workspace_id, first, last + LOOK_AHEAD), []
    for step in days:
        on = _next_working(due_on + timedelta(days=step), days_off)
        # "It's due on Sunday" makes no sense on Monday
        if step >= 0 or on <= due_on:
            found.append((step, on))
    return found


def plan_reminders(invoice) -> None:
    """For an invoice that was sent just now. The caller holds the client."""
    client = invoice.client
    if invoice.kind != InvoiceKind.INVOICE or not client.gets_reminders or not invoice.due_date:
        return
    if why_not(invoice):
        return
    plan = plan_of(client)
    steps = {step["days"]: step for step in plan.steps}
    # Its own date may lie in the past
    sent_on = max(invoice.date, today_in(invoice.workspace))
    planned = planned_days(plan, sent_on=sent_on, due_on=invoice.due_date, workspace_id=invoice.workspace_id)
    InvoiceReminder.objects.bulk_create(
        InvoiceReminder(
            **{"workspace": invoice.workspace, "invoice": invoice, "days": days, "on": on},
            **{"subject": steps[days]["subject"], "text": steps[days]["text"], "asks_first": plan.asks_first},
        )
        for days, on in planned
    )


# Whether it may go


def reasons(invoices) -> dict[UUID, tuple[str, Decimal]]:
    """Why each of these sent invoices gets no reminder now, and what's left to pay. Empty: it can go."""
    stands = settled(invoices)
    waiting = Payment.objects.filter(invoice__in=stands, kind=PaymentKind.PAYMENT, state=PaymentState.WAITING)
    waiting, found = set(waiting.values_list("invoice_id", flat=True)), {}
    for invoice in invoices:
        stand, reason = stands[invoice.id], ""
        if stand.state == InvoiceState.CREDITED:
            reason = ReminderReason.CREDITED
        elif not stand.still_to_pay:
            reason = ReminderReason.PAID
        elif invoice.id in waiting:
            reason = ReminderReason.ON_ITS_WAY
        elif invoice.reminders_paused:
            reason = ReminderReason.PAUSED
        found[invoice.id] = (reason, stand.still_to_pay)
    return found


def why_not(invoice) -> str:
    return reasons([invoice])[invoice.id][0]


def fill_in(text, invoice, left) -> str:
    """Only these words are filled in. Anything else in braces stays as it was typed."""
    words = {"{due}": day_name(invoice.due_date) if invoice.due_date else "", "{client}": invoice.client.name}
    words |= {"{left}": money_words(left, invoice.currency), "{number}": invoice.number or "{number}"}
    # In one go, so a client called "{left}" stays one
    parts = [text]
    for name, value in words.items():
        parts = [
            piece
            for index, part in enumerate(parts)
            for piece in (_split(part, name, value) if index % 2 == 0 else [part])
        ]
    return "".join(parts)


def _split(text, name, value) -> list[str]:
    """The text around each ``name``, with its value in between. Every second one is a value."""
    pieces = []
    for index, piece in enumerate(text.split(name)):
        pieces += [value, piece] if index else [piece]
    return pieces


# Sending


def _skip(rows, reason, by=None) -> None:
    ids = [row.id for row in rows]
    now = timezone.now()
    InvoiceReminder.objects.filter(id__in=ids).update(state=ReminderState.SKIPPED, reason=reason, by=by, updated_at=now)


def _open_ones(client):
    """Those that didn't go yet. Nobody else changes them until this is saved."""
    related = ("invoice__workspace", "invoice__client", "invoice__owner", "invoice__sent_by")
    rows = InvoiceReminder.objects.select_for_update(no_key=True, of=("self",)).select_related(*related)
    return rows.filter(invoice__client=client, state__in=(ReminderState.PLANNED, ReminderState.WAITING))


def _mail(rows, left, today, by) -> bool:
    """One email per address about all of these, the firmest first. Whether anyone got it, and if so it's stored.

    The caller holds ``money_lock``.
    """
    rows = sorted(rows, key=lambda row: (-(row.days or 0), row.invoice.due_date, row.invoice.number))
    first, others = rows[0], rows[1:]
    invoice = first.invoice
    subject = fill_in(first.subject, invoice, left[invoice.id])[:200]
    text = fill_in(first.text, invoice, left[invoice.id])
    # In the email each has its own link. That opens the invoice for anyone, so it's not kept
    lines = {row.id: _line(row.invoice, left[row.invoice_id]) for row in others}
    links = [f"{lines[row.id]}: {_origin()}{link_path(row.invoice)}" for row in others]
    emails = list(dict.fromkeys(invoice_contacts(invoice.client).values_list("email", flat=True)))
    got_it = False
    for email in emails:
        try:
            _send(
                [email],
                invoice.workspace,
                path=link_path(invoice),
                subject=subject,
                heading=subject,
                body=text,
                button="See the invoice",
                quote="\n".join(["Also open:", *links]) if links else "",
                reply_to=reply_address(invoice),
                timeout=SECONDS_FOR_MAIL,
            )
            got_it = True
        except smtplib.SMTPRecipientsRefused as error:
            # That's about this address only
            log_exception(error)
        except Exception as error:
            log_exception(error)
            if not got_it:
                return False
    if not got_it:
        return False
    now = timezone.now()
    for row in rows:
        row.state, row.reason, row.sent_at, row.on, row.by = ReminderState.SENT, "", now, today, by
        row.amount = round_money(left[row.invoice_id], row.invoice.currency)
        # Someone looking at one invoice reads about that one
        row.subject = fill_in(row.subject, row.invoice, left[row.invoice_id])[:200]
        row.text = lines.get(row.id, text)
        row.save()
    return True


def _line(invoice, left) -> str:
    return f"{invoice.number}, {money_words(left, invoice.currency)}"


def _origin() -> str:
    return (settings.WEB_URL or settings.APP_BASE_URL or "").rstrip("/")


def without_link(text) -> str:
    """A line about another invoice in the same email, as it was kept before: with a link that opens it for anyone."""
    return KEPT_LINK.sub(r"\1", text)


def _look_at_pages(invoice_ids) -> set[UUID]:
    """Ask Stripe about pages that are open. Answers the invoices nobody can tell about, because it didn't answer."""
    # It builds on the payments, and only this needs it
    from plane.utils.online_payments import refresh_page
    from plane.utils.stripe_gate import AccountGone

    unsure = set()
    pages = PaymentPage.objects.filter(invoice__in=invoice_ids, state__in=PAGE_IS_OPEN)
    for page in pages.select_related("account", "invoice"):
        try:
            refresh_page(page)
        except AccountGone:
            # Nobody can pay on it anymore
            continue
        except Exception as error:
            log_exception(error)
            unsure.add(page.invoice_id)
    return unsure


def _paying_now(invoice_ids) -> set[UUID]:
    pages = PaymentPage.objects.filter(invoice__in=invoice_ids, state__in=PAGE_IS_OPEN)
    return set(pages.filter(created_at__gt=timezone.now() - PAYING_TAKES).values_list("invoice_id", flat=True))


def _there(client) -> tuple[date, int]:
    """The day and the hour where the client is."""
    now = timezone.now().astimezone(ZoneInfo(client.timezone or client.workspace.timezone))
    return now.date(), now.hour


def _got_one(client, today) -> bool:
    return InvoiceReminder.objects.filter(invoice__client=client, state=ReminderState.SENT, on=today).exists()


def remind_clients() -> None:
    """Everything that's due this morning. Each client is on their own."""
    # It's tomorrow already in a part of the world
    soon = timezone.now().date() + timedelta(days=1)
    planned = InvoiceReminder.objects.filter(state=ReminderState.PLANNED, on__lte=soon).order_by()
    clients = ClientCompany.objects.filter(id__in=planned.values("invoice__client"), workspace__deleted_at=None)
    is_on = {}
    for client in clients.select_related("workspace").order_by("id"):
        slug = client.workspace.slug
        try:
            if is_on.setdefault(slug, None) is None:
                is_on[slug] = module_on(slug, "billing")
            if is_on[slug]:
                _remind(client)
        except Exception as error:
            log_exception(error)


def _remind(client) -> None:
    today, hour = _there(client)
    if hour < MORNING:
        return
    planned = InvoiceReminder.objects.filter(invoice__client=client, state=ReminderState.PLANNED, on__lte=today)
    invoice_ids = set(planned.filter(on=today).values_list("invoice_id", flat=True))
    unsure = _look_at_pages(invoice_ids) if invoice_ids else set()
    with money_lock(client.id):
        rows = list(_open_ones(client))
        _skip([row for row in rows if row.state == ReminderState.PLANNED and row.on < today], ReminderReason.PASSED)
        due = [row for row in rows if row.state == ReminderState.PLANNED and row.on == today]
        # One that was planned for today in the meantime waits for the next run
        due = [row for row in due if row.invoice_id in invoice_ids]
        if not due:
            return
        busy = unsure | _paying_now(invoice_ids)
        if hour >= NOON:
            _move([row for row in due if row.invoice_id in busy], today)
            return
        due = _still_open([row for row in due if row.invoice_id not in busy])
        due = _firmest(due)
        left = {invoice_id: amount for invoice_id, (_, amount) in reasons([row.invoice for row in due]).items()}
        replaced = {row.invoice_id for row in due}
        waiting = [row for row in rows if row.state == ReminderState.WAITING and row.invoice_id in replaced]
        to_look_at = [row for row in due if row.asks_first]
        to_send = [row for row in due if not row.asks_first]
        for row in to_look_at:
            row.state = ReminderState.WAITING
            row.save(update_fields=["state", "updated_at"])
            _tell_it_waits(row, left[row.invoice_id])
        if to_send and _got_one(client, today):
            _move(to_send, today)
            to_send = []
        if to_send and not invoice_contacts(client).exists():
            _tell_no_address(client, to_send)
            _skip(to_send, ReminderReason.NO_ADDRESS)
            to_send = []
        if to_send and not _mail(to_send, left, today, by=None):
            to_send = []
        gone = {row.invoice_id for row in [*to_look_at, *to_send]}
        _skip([row for row in waiting if row.invoice_id in gone], ReminderReason.PASSED)


def _still_open(rows) -> list[InvoiceReminder]:
    """Without those that may not go, which are skipped with the reason."""
    found, going = reasons([row.invoice for row in rows]), []
    skipped = defaultdict(list)
    for row in rows:
        reason = found[row.invoice_id][0]
        (skipped[reason] if reason else going).append(row)
    for reason, those in skipped.items():
        _skip(those, reason)
    return going


def _firmest(rows) -> list[InvoiceReminder]:
    """One of each invoice. A weekend can put two on the same day."""
    last = {row.invoice_id: row for row in sorted(rows, key=lambda row: row.days)}
    going = {row.id for row in last.values()}
    _skip([row for row in rows if row.id not in going], ReminderReason.PASSED)
    return list(last.values())


def _move(rows, today) -> None:
    if rows:
        on = working_day(rows[0].workspace_id, today + timedelta(days=1))
        InvoiceReminder.objects.filter(id__in=[row.id for row in rows]).update(on=on, updated_at=timezone.now())


# By hand


def skip_reminder(invoice, reminder_id, *, by) -> None:
    with money_lock(invoice.client_id):
        row = _of(invoice, reminder_id)
        if row.state not in (ReminderState.PLANNED, ReminderState.WAITING):
            raise _over(row)
        _skip([row], ReminderReason.PERSON, by)


def send_waiting(invoice, reminder_id, *, by) -> None:
    """One that waits for someone to look at it."""

    def pick(fresh):
        row = _of(invoice, reminder_id)
        if row.state == ReminderState.PLANNED:
            raise InvoiceConflict("planned", f"This reminder goes out by itself on {day_name(row.on)}.")
        if row.state != ReminderState.WAITING:
            raise _over(row)
        row.invoice = fresh
        return row

    _send_by_hand(invoice, pick, by)


def send_now(invoice, subject, text, *, by) -> None:
    def make(fresh):
        today, _ = _there(fresh.client)
        rows = InvoiceReminder.objects.filter(invoice=fresh, state=ReminderState.SENT, on=today)
        if rows.exists():
            raise InvoiceConflict("today", f"{fresh.client.name} got a reminder for this invoice today.")
        return InvoiceReminder(workspace=fresh.workspace, invoice=fresh, on=today, subject=subject, text=text)

    _send_by_hand(invoice, make, by)


def _of(invoice, reminder_id) -> InvoiceReminder:
    return InvoiceReminder.objects.select_for_update(no_key=True).get(pk=reminder_id, invoice=invoice)


def _over(row) -> InvoiceConflict:
    text = "This reminder went out already." if row.state == ReminderState.SENT else "This reminder was skipped."
    return InvoiceConflict(row.state, text)


def _send_by_hand(invoice, find, by) -> None:
    if _look_at_pages([invoice.id]):
        text = "We couldn't check if this was paid a moment ago. Try again in a minute."
        raise InvoiceConflict("unsure", text)
    with money_lock(invoice.client_id):
        related = ("workspace", "client__workspace", "owner", "sent_by")
        fresh = Invoice.objects.select_related(*related).get(pk=invoice.pk)
        row = find(fresh)
        reason, left = reasons([fresh])[fresh.id]
        if reason:
            raise InvoiceConflict(reason, WHY_NOT[reason])
        if not invoice_contacts(fresh.client).exists():
            raise InvoiceConflict("no_address", f"Nobody at {fresh.client.name} gets invoices yet.")
        if not _mail([row], {fresh.id: left}, _there(fresh.client)[0], by):
            raise MailIsDown


def stop_reminders(client) -> None:
    """This client gets none anymore. The caller holds ``money_lock``."""
    _skip(list(_open_ones(client)), ReminderReason.PERSON)


# Who hears about it


def _tell_owner(invoice, key, params, subject, body) -> None:
    notify(
        who_answers_for(invoice),
        workspace=invoice.workspace,
        module="billing",
        record=invoice,
        text_key=f"payments.notify.{key}",
        params={"number": invoice.number, "client": invoice.client.name, **params},
        url=f"/{invoice.workspace.slug}/invoices/{invoice.id}/",
        email={"subject": subject, "heading": subject, "body": body, "button": "Open the invoice"},
    )


def _tell_it_waits(row, left) -> None:
    invoice, amount = row.invoice, money_words(left, row.invoice.currency)
    subject = f"A reminder for {invoice.number} waits for you"
    body = f"{invoice.client.name} still has to pay {amount}. Read it, and send it or skip it."
    _tell_owner(invoice, "reminder_waits", {"amount": amount}, subject, body)


def _tell_no_address(client, rows) -> None:
    """Once for each invoice."""
    told = InvoiceReminder.objects.filter(
        invoice__in=[row.invoice_id for row in rows], reason=ReminderReason.NO_ADDRESS
    )
    told = set(told.values_list("invoice_id", flat=True))
    for row in rows:
        if row.invoice_id not in told:
            subject = f"We couldn't remind {client.name} about {row.invoice.number}"
            body = "Nobody there gets invoices yet. Add someone, and the next reminder goes out."
            _tell_owner(row.invoice, "reminder_no_address", {}, subject, body)


def _said_late(workspace, invoice):
    history = RecordActivity.objects.filter(workspace=workspace, record_type=Invoice.RECORD_TYPE, record_id=invoice)
    return history.filter(verb="late")


def tell_late() -> None:
    """Write once in the history of an invoice that its due date passed. Automations listen to it."""
    said = _said_late(OuterRef("workspace"), OuterRef("pk"))
    today = timezone.now().date()
    late = Invoice.objects.filter(
        **{"kind": InvoiceKind.INVOICE, "state__in": (InvoiceState.SENT, InvoiceState.PARTLY_PAID)},
        **{"due_date__gte": today - timedelta(days=LATE_IS_NEWS + 1), "due_date__lte": today},
        workspace__deleted_at=None,
    )
    for invoice in late.filter(~Exists(said)).select_related("workspace").order_by("id"):
        there = today_in(invoice.workspace)
        if not there - timedelta(days=LATE_IS_NEWS) <= invoice.due_date < there:
            continue
        try:
            if module_on(invoice.workspace.slug, "billing"):
                _tell_late(invoice)
        except Exception as error:
            log_exception(error)


def _tell_late(invoice) -> None:
    with money_lock(invoice.client_id):
        said = _said_late(invoice.workspace_id, invoice.id)
        # Money that's on its way was sent in time, as far as anyone knows
        if why_not(invoice) in ("", ReminderReason.PAUSED) and not said.exists():
            record_activity(invoice, "late", actor=None)
