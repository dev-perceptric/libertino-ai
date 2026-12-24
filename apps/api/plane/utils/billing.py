# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""How a workspace invoices: who it is, its bank account, its tax rates, and what's still missing."""

# Python imports
import re
from zoneinfo import ZoneInfo

# Django imports
from django.db import transaction
from django.db.models import Q
from django.utils import timezone

# Module imports
from plane.app.permissions import ROLE
from plane.bgtasks.notify_task import send_record_emails
from plane.db.models import BillingSettings, ClientContact, Invoice, MoneyAccess, WorkspaceMember
from plane.utils.activity import Change
from plane.utils.budget_periods import day_name
from plane.utils.client_portal import person_name

ADDRESS = ("line1", "line2", "postal_code", "city", "region", "country")
BANK = ("holder", "bank_name", "iban", "bic", "account_number", "bank_code", "note")
# In an email. The account number has its own words
BANK_PARTS = {
    "holder": "the account holder",
    "bank_name": "the name of the bank",
    "bic": "the BIC",
    "bank_code": "the bank code",
    "note": "the note",
}
# The app's languages, see ``apps/live/src/lib/documents/format.ts``
LANGUAGES = (
    *("en", "fr", "es", "ja", "zh-CN", "zh-TW", "ru", "it", "cs", "sk", "de", "ua", "pl", "ko"),
    *("pt-BR", "id", "ro", "vi-VN", "tr-TR", "ka-ge", "nl", "bg"),
)
# How long an IBAN is in each country, from the registry of SWIFT
IBAN_LENGTHS = {
    code: length
    for length, codes in {
        15: "NO",
        16: "BE",
        18: "DK FI FK FO GL NL SD",
        19: "MK SI",
        20: "AT BA EE KZ LT LU MN XK",
        21: "CH HR LI LV",
        22: "BG BH CR DE GB GE IE ME RS VA",
        23: "AE GI IL IQ OM SO TL",
        24: "AD CZ ES MD PK RO SA SE SK TN VG",
        25: "LY PT ST",
        26: "IS TR",
        27: "BI DJ FR GR IT MC MR SM",
        28: "AL AZ BY CY DO GT HU LB NI PL SV",
        29: "BR EG PS QA UA",
        30: "JO KW MU YE",
        31: "MT SC",
        32: "LC",
        33: "RU",
    }.items()
    for code in codes.split()
}


def check_iban(text: str) -> str:
    """The IBAN as banks write it, without spaces. Raises ``ValueError`` when there's a typo in it."""
    iban = re.sub(r"\s", "", text).upper()
    if not re.fullmatch(r"[A-Z]{2}[0-9]{2}[A-Z0-9]+", iban) or len(iban) != IBAN_LENGTHS.get(iban[:2]):
        raise ValueError("This IBAN isn't right. Check it for a typo.")
    if int("".join(str(int(letter, 36)) for letter in iban[4:] + iban[:4])) % 97 != 1:
        raise ValueError("This IBAN isn't right. Check it for a typo.")
    return iban


def billing_settings(workspace) -> BillingSettings:
    """What was filled in, or an empty one that isn't saved."""
    return BillingSettings.objects.filter(workspace=workspace).first() or BillingSettings(workspace=workspace)


def rate_for(client):
    """The tax rate that goes on a new line for this client: their own, else the default. None: no tax."""
    return client.tax_rate or client.workspace.tax_rates.filter(is_default=True, archived_at__isnull=True).first()


def full_address(address) -> dict:
    return {name: address.get(name, "") for name in ADDRESS}


def address_line(address) -> str:
    """An address on one line, such as for the history."""
    return ", ".join(address[name] for name in ADDRESS if address.get(name))


def has_address(address) -> bool:
    return bool(address.get("line1") and address.get("city") and address.get("country"))


def knows_tax(settings) -> bool:
    """Whether someone said if we add tax. Having a rate says so too."""
    return settings.answered_tax or settings.workspace.tax_rates.exists()


def our_missing(settings, has_tax: bool) -> list[str]:
    """What we still have to fill in before an invoice can go out."""
    bank = settings.bank
    is_there = {
        "legal_name": settings.legal_name,
        "address": has_address(settings.address),
        "bank": bank.get("holder") and (bank.get("iban") or bank.get("account_number")),
        "payment_days": settings.payment_days is not None,
        "tax": has_tax or knows_tax(settings),
        "tax_number": settings.tax_number or not has_tax,
    }
    return [name for name, there in is_there.items() if not there]


def client_missing(client, rates) -> list[str]:
    """The same for a client. ``rates`` are the ones on the invoice. Without tax because of where the client is, their
    own tax number has to be on it."""
    needs_number = any(rate and not rate.percent and rate.note for rate in rates)
    is_there = {
        "address": has_address(client.billing_address),
        "tax_number": client.tax_number or not needs_number,
    }
    return [name for name, there in is_there.items() if not there]


def invoice_contacts(client):
    """Who gets the invoices of a client."""
    return ClientContact.objects.filter(company=client, handles_invoices=True).select_related("user")


def contact_ref(contact) -> dict:
    name = person_name(contact.user) if contact.user else contact.name
    return {"contact_id": str(contact.id), "name": name, "email": contact.email}


def _team_of(record):
    return WorkspaceMember.objects.filter(
        workspace=record.workspace_id, is_active=True, role__gte=ROLE.MEMBER.value, member__is_active=True
    )


def reply_address(invoice) -> str | None:
    """Where the client's answer to the email goes: its owner, else who sent it, as long as they're on the team."""
    people = [person for person in (invoice.owner, invoice.sent_by) if person]
    there = set(_team_of(invoice).filter(member__in=people).values_list("member_id", flat=True))
    return next((person.email for person in people if person.id in there), None)


def who_answers_for(invoice) -> list:
    """Who hears about an invoice: its owner, or everyone who sees all money once the owner can't open it anymore."""
    team = _team_of(invoice)
    if invoice.owner_id and team.filter(member=invoice.owner_id).exists():
        if Invoice.readable_by(invoice.owner, invoice.workspace.slug).filter(pk=invoice.pk).exists():
            return [invoice.owner_id]
    return _who_sees_all(team)


def _who_sees_all(team) -> list:
    sees_all = Q(role=ROLE.ADMIN.value) | Q(money_access=MoneyAccess.ALL)
    return list(team.filter(sees_all).values_list("member_id", flat=True))


def who_answers_for_budget(budget) -> list:
    """The same for a budget: its owner, as long as they see its amounts."""
    from plane.utils.money import Money

    if budget.owner and Money(budget.owner, budget.workspace.slug).sees(budget):
        return [budget.owner_id]
    return _who_sees_all(_team_of(budget))


def settings_url(workspace) -> str:
    return f"/{workspace.slug}/settings/billing"


def client_url(client) -> str:
    return f"/{client.workspace.slug}/clients/{client.id}/?tab=billing"


def missing_for(client, settings, rates, *, with_recipient=True) -> list[dict]:
    """What an invoice for this client still needs, and where to fill it in."""
    ours = [{"key": key, "url": settings_url(client.workspace)} for key in our_missing(settings, any(rates))]
    theirs = [f"client_{key}" for key in client_missing(client, rates)]
    if with_recipient and not invoice_contacts(client).exists():
        theirs.append("recipient")
    return ours + [{"key": key, "url": client_url(client)} for key in theirs]


def _in_words(parts) -> str:
    return " and ".join(filter(None, [", ".join(parts[:-1]), parts[-1]]))


def _last_digits(bank) -> str:
    number = _account(bank)
    # A very short number would be given away
    return number[-4:] if len(number) >= 8 else ""


def masked_bank(bank) -> str | None:
    """An account as the history shows it."""
    if not _account(bank):
        return None
    return f"•••• {_last_digits(bank)}".strip()


def _account(bank) -> str:
    return bank.get("iban") or bank.get("account_number") or ""


def bank_changes(before, after) -> list[Change]:
    """What the history says about new bank details: each part on its own, and never a full account number."""
    changes = []
    if _account(before) != _account(after):
        changes.append(Change("bank", masked_bank(before), masked_bank(after)))
    for name in BANK:
        if name in ("iban", "account_number") or before.get(name) == after.get(name):
            continue
        # That it changed is enough for a code
        shown = [None, None] if name == "bank_code" else [before.get(name), after.get(name)]
        changes.append(Change(f"bank_{name.removeprefix('bank_')}", *shown))
    return changes


def mail_admins(workspace, url, title, body, button) -> None:
    """Mail every admin once it's saved, also the one who did it: someone may be using their account.

    No notification switch turns this off. Only for changes to where the money goes.
    """
    admins = WorkspaceMember.objects.filter(workspace=workspace, role=ROLE.ADMIN.value, is_active=True)
    ids = [str(user_id) for user_id in admins.values_list("member_id", flat=True)]
    transaction.on_commit(
        lambda: send_record_emails.delay(
            ids, str(workspace.id), url, subject=title, heading=title, body=body, button=button
        ),
        robust=True,
    )


def moment_now(workspace) -> str:
    """Such as "December 22, 2026 at 10:00", where the workspace is."""
    now = timezone.now().astimezone(ZoneInfo(workspace.timezone))
    return f"{day_name(now.date())}, {now.year} at {now:%H:%M}"


def tell_admins_about_bank(settings, before, by) -> None:
    """Mail every admin which bank details changed."""
    workspace = settings.workspace
    last = _last_digits(settings.bank)
    bank, is_same = settings.bank, _account(settings.bank) == _account(before)
    parts = [] if is_same else ["the account number"]
    parts += [text for name, text in BANK_PARTS.items() if before.get(name) != bank.get(name)]
    if is_same and last:
        shows = f"The account number stayed the same, and ends in {last}."
    elif is_same:
        shows = "The account number stayed the same."
    elif last:
        shows = f"New invoices will show an account that ends in {last}."
    elif any(settings.bank.values()):
        shows = "New invoices will show the new account."
    else:
        shows = "New invoices will show no account."
    body = (
        f"{person_name(by)} changed them on {moment_now(workspace)}. "
        f"What changed: {_in_words(parts)}. {shows} "
        "If this wasn't agreed, change them back and tell your team."
    )
    title = "Your bank details for invoices were changed"
    mail_admins(workspace, settings_url(workspace), title, body, "Check the details")
