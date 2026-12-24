# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""One of each record, straight into the database, with something secret in every place that can hold it."""

from datetime import date, datetime, timedelta, timezone
from decimal import Decimal
from types import SimpleNamespace

from plane.db.models import (
    Booking,
    Budget,
    ClientCompany,
    ClientCompanyProject,
    ClientContact,
    Expense,
    Invoice,
    InvoiceLine,
    Issue,
    PersonCost,
    Proposal,
    TimeOff,
    TimeOffKind,
)
from plane.tests.deals import FIXED, HOURS, add_lines, offer
from plane.tests.factories import ProjectFactory, ProjectMemberFactory
from plane.utils.budget_periods import today_in
from plane.utils.modules import turn_on
from plane.utils.time_off.kinds import set_up

NOTE = "PRIVATE NOTE"
HIDDEN = "Merger"
RATE = "61.55"
COST = "37.77"
SENT = datetime(2026, 12, 2, 9, tzinfo=timezone.utc)
# What search, a key and a webhook never give to anyone
SECRETS = (NOTE, HIDDEN, RATE, COST, "/i/", "/p/", "link-", "invitation-", "hourly_rate", "token")


def one_of_each(workspace, owner, person=None, *, name="Bakery") -> SimpleNamespace:
    """``owner`` runs the workspace and the private project. ``person`` looks after the rest."""
    person = person or owner
    for module in ("sales", "billing", "planning", "time_off"):
        turn_on(workspace, module)
    set_up(workspace)
    slug, today = workspace.slug, today_in(workspace)

    def project(name, key, *people, **fields):
        row = ProjectFactory(workspace=workspace, name=name, identifier=key, **fields)
        for user in people:
            ProjectMemberFactory(project=row, workspace=workspace, member=user, role=20 if user == owner else 15)
        return row

    shop = project("Shop", "SHOP", *{owner, person})
    hidden = project(HIDDEN, "MRG", owner, network=0)
    client = ClientCompany.objects.create(
        **{"workspace": workspace, "name": name, "website": f"https://{name.lower()}.test", "phone": "030 1234"},
        **{"hourly_rate": Decimal(RATE), "note": NOTE, "owner": person, "currency": "USD"},
    )
    for row in (shop, hidden):
        ClientCompanyProject.objects.create(company=client, project=row)
    contact = ClientContact.objects.create(
        **{"company": client, "name": f"Ann {name}", "email": f"ann@{name.lower()}.test", "note": NOTE},
        **{"token": f"invitation-{slug}", "invited_at": SENT, "job_title": "Owner"},
    )
    deal = offer(HOURS, FIXED, name=f"{name} website", client=client, owner=person, main_contact=contact)
    # The first number is for what a test makes itself
    Budget.objects.filter(pk=deal.budget_id).update(number="BUD-0899")
    proposal = Proposal.objects.create(
        **{"workspace": workspace, "deal": deal, "version": 1, "state": "sent", "language": "en"},
        **{"title": f"{name} proposal", "number": "PRO-0001", "sent_at": SENT, "valid_until": today + timedelta(20)},
        **{"link_token": f"link-proposal-{slug}", "message": NOTE, "subtotal": Decimal(10000)},
        **{"content": {"intro": NOTE}, "snapshot": {"budget": {"kind": "one_off", "currency": "USD"}}},
    )
    budget = Budget.objects.create(
        **{"workspace": workspace, "client": client, "project": hidden, "owner": person, "name": f"{name} care"},
        **{"number": "BUD-0900", "currency": "USD", "note": NOTE, "po_number": "PO-77"},
    )
    [line] = add_lines(budget, [HOURS])
    expense = Expense.objects.create(
        **{"workspace": workspace, "number": "EXP-0900", "budget": budget, "service": line, "person": person},
        **{"date": date(2026, 12, 10), "vendor": f"{name} photos", "text": "Photos of the shop", "payer": "client"},
        **{"amount": 250, "currency": "USD", "net_amount": 250, "billable_amount": 300, "created_by": person},
    )
    invoice = Invoice.objects.create(workspace=workspace, client=client, currency="USD", owner=person)
    InvoiceLine.objects.create(invoice=invoice, budget=budget, text="Design in December", usual=4000, amount=4000)
    for field, value in {
        **{"number": "INV-0001", "state": "sent", "sent_at": SENT, "date": date(2026, 12, 2), "note": NOTE},
        **{"due_date": date(2027, 1, 2), "subtotal": 4000, "tax": 0, "total": 4000, "reference": f"{name} winter"},
        **{"link_token": f"link-invoice-{slug}", "content": {"note": NOTE}},
    }.items():
        setattr(invoice, field, value)
    invoice.save()
    days = {"first_day": today + timedelta(days=1), "last_day": today + timedelta(days=3)}
    issue = Issue.objects.create(name=f"{HIDDEN} plan", project=hidden, workspace=workspace)
    booking = Booking.objects.create(workspace=workspace, project=shop, user=person, note=NOTE, **days)
    secret_booking = Booking.objects.create(
        workspace=workspace, project=hidden, user=person, note=NOTE, issue=issue, **days
    )
    sick = TimeOffKind.objects.get(workspace=workspace, preset="sick")
    later = {name: day + timedelta(days=7) for name, day in days.items()}
    time_off = TimeOff.objects.create(
        workspace=workspace, person=person, kind=sick, state="approved", note=NOTE, approved_as="added", **later
    )
    PersonCost.objects.create(workspace=workspace, person=person, amount=Decimal(COST), currency="USD")
    return SimpleNamespace(
        **{"workspace": workspace, "owner": owner, "person": person, "shop": shop, "hidden": hidden, "line": line},
        **{"client": client, "contact": contact, "deal": deal, "proposal": proposal, "budget": budget},
        **{"expense": expense, "invoice": invoice, "booking": booking, "time_off": time_off},
        secret_booking=secret_booking,
    )
