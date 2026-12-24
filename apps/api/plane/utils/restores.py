# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Bringing back what was deleted: who may, what has to be right first, and what's put in order afterwards.

Whoever may delete a record may also restore it. Each kind has a ``Restore`` in ``plane.utils.registry.RESTORES``.
"""

# Python imports
from datetime import timedelta
from functools import cached_property
from uuid import UUID

# Django imports
from django.conf import settings
from django.db import IntegrityError, transaction
from django.db.models import Max, Q, QuerySet
from django.utils import timezone

# Module imports
from plane.db.models import (
    Booking,
    Budget,
    BudgetState,
    ClientCompany,
    ClientContact,
    Deal,
    DeletedRecord,
    Expense,
    FileAsset,
    Proposal,
    ProposalState,
    TimeEntry,
    WorkItemService,
    WorkspaceMember,
)
from plane.utils import registry
from plane.utils.activity import record_activity
from plane.utils.budget_periods import arrange_periods
from plane.utils.client_portal import PortalError, person_name
from plane.utils.clients import clean_contact_email
from plane.utils.deal_rules import DealError, check_open
from plane.utils.deleted import RESTORE_DAYS, bring_back
from plane.utils.expenses import CantSave, ExpenseSaver, expenses_for, hold_budgets, with_all
from plane.utils.modules import modules_on
from plane.utils.money import Money
from plane.utils.planning.access import PlanAccess
from plane.utils.planning.errors import BookingError
from plane.utils.planning.saver import BookingSaver
from plane.utils.time_tracking import ProjectClients, with_client

TAKEN = "Something took its place in the meantime, so it can't come back."


class CantRestore(Exception):
    """Why it stays deleted, in words for the person who tried."""


def days_to_restore() -> int:
    return min(RESTORE_DAYS, settings.HARD_DELETE_AFTER_DAYS)


class Restore:
    """How one kind of record comes back, for one person in one workspace."""

    record_type = ""
    module = ""
    # Links that ``after`` puts back itself
    leave: tuple[str, ...] = ()

    def __init__(self, user, workspace):
        self.user, self.workspace = user, workspace

    @cached_property
    def money(self) -> Money:
        return Money(self.user, self.workspace.slug)

    def records(self) -> QuerySet:
        """The deleted ones this person may bring back."""
        raise NotImplementedError

    def describe(self, ids: list[UUID]) -> dict[UUID, dict]:
        """The ``name`` and ``detail`` of these. No amounts or notes."""
        raise NotImplementedError

    def check(self, record) -> None:
        """Hold what it hangs on, and raise a ``CantRestore`` when it can't come back now."""

    def bring_back(self, kept: DeletedRecord, record) -> int:
        """Do it. Returns how many things that belonged to it couldn't come along."""
        try:
            with transaction.atomic():
                record = bring_back(kept, leave=self.leave)
        except IntegrityError:
            raise CantRestore(TAKEN)
        left_out = self.after(record, kept)
        record_activity(record, "restored", actor=self.user)
        return left_out

    def after(self, record, kept: DeletedRecord) -> int:
        return 0

    def team_emails(self) -> set[str]:
        """Whoever is on the team sees more than a client should, so they can't be both."""
        team = WorkspaceMember.objects.filter(workspace=self.workspace, is_active=True)
        return {email.lower() for email in team.values_list("member__email", flat=True) if email}

    @staticmethod
    def needs(kind, record) -> None:
        if record is not None and record.deleted_at:
            raise CantRestore(f"Restore the {kind} {record.name} first.")


def _held(model, pk):
    """This row, deleted or not, held until the end of the transaction."""
    return model.all_objects.select_for_update(of=("self",)).get(pk=pk) if pk else None


class RestoreClient(Restore):
    record_type, module = "client", "clients"

    def records(self):
        found = ClientCompany.all_objects.filter(workspace=self.workspace, deleted_at__isnull=False)
        return found if self.money.is_admin else found.none()

    def describe(self, ids):
        clients = ClientCompany.all_objects.in_bulk(ids)
        team, people = self.team_emails(), {client_id: [] for client_id in clients}
        contacts = ClientContact.all_objects.filter(company__in=ids, invited_at__isnull=False).select_related("user")
        for contact in contacts.order_by("name", "email"):
            client = clients[contact.company_id]
            if contact.deleted_at == client.deleted_at and not client.archived_at and contact.email.lower() not in team:
                people[client.id].append(_known_as(contact))
        # Who can open the portal again, because that's more than someone thinks of when they restore a client
        return {
            client.id: {"name": client.name, "detail": "", "people": people[client.id]} for client in clients.values()
        }

    def check(self, record):
        same = ClientCompany.objects.filter(workspace=self.workspace, name__iexact=record.name).first()
        if same:
            raise CantRestore(f"There's another client called {same.name} now. Rename that one first.")

    def after(self, record, kept):
        """Someone who joined the team since stays out of the portal."""
        team = self.team_emails()
        joined = [contact.id for contact in record.contacts.all() if contact.email.lower() in team]
        return ClientContact.objects.filter(id__in=joined).update(deleted_at=timezone.now())


def _known_as(contact) -> str:
    return (person_name(contact.user) if contact.user else contact.name) or contact.email


class RestoreContact(Restore):
    record_type, module = "client_contact", "clients"

    def records(self):
        found = ClientContact.all_objects.filter(workspace=self.workspace, deleted_at__isnull=False)
        return found if self.money.is_admin else found.none()

    def describe(self, ids):
        team = self.team_emails()
        contacts = ClientContact.all_objects.filter(id__in=ids).select_related("company", "user")
        return {
            row.id: {
                "name": _known_as(row),
                "detail": row.company.name if row.company else "",
                "people": [_known_as(row)]
                if row.invited_at and not row.company.archived_at and row.email.lower() not in team
                else [],
            }
            for row in contacts
        }

    def check(self, record):
        client = _held(ClientCompany, record.company_id)
        self.needs("client", client)
        clean_contact_email(self.workspace.slug, record.email)
        same = ClientContact.objects.filter(workspace=self.workspace, company=client, email__iexact=record.email)
        if same.exists():
            place = f" at {client.name}" if client else ""
            raise CantRestore(f"{record.email} is a contact{place} already.")


class RestoreDeal(Restore):
    record_type, module = "deal", "sales"

    def records(self):
        found = Deal.all_objects.filter(workspace=self.workspace, deleted_at__isnull=False)
        if self.money.is_admin:
            return found
        return found.filter(owner=self.user) if self.money.sees_some else found.none()

    def describe(self, ids):
        rows = Deal.all_objects.filter(id__in=ids).values_list("id", "name", "client__name")
        return {deal_id: {"name": name, "detail": client} for deal_id, name, client in rows}

    def check(self, record):
        self.needs("client", _held(ClientCompany, record.client_id))

    def after(self, record, kept):
        contact = record.main_contact
        if contact and contact.company_id != record.client_id:
            Deal.objects.filter(pk=record.pk).update(main_contact=None)
        return 0


class RestoreProposal(Restore):
    """Only drafts are ever deleted."""

    record_type, module = "proposal", "sales"

    def records(self):
        found = Proposal.all_objects.filter(workspace=self.workspace, deleted_at__isnull=False)
        if self.money.is_admin:
            return found
        return found.filter(deal__owner=self.user) if self.money.sees_some else found.none()

    def describe(self, ids):
        rows = Proposal.all_objects.filter(id__in=ids).values_list("id", "title", "deal__name")
        return {proposal_id: {"name": title or deal, "detail": deal} for proposal_id, title, deal in rows}

    def check(self, record):
        deal = _held(Deal, record.deal_id)
        self.needs("deal", deal)
        check_open(deal)
        versions = Proposal.objects.filter(deal=deal)
        if versions.filter(state=ProposalState.DRAFT).exists():
            raise CantRestore("There's a newer draft of this proposal.")
        newest = versions.aggregate(version=Max("version"))["version"] or 0
        if newest >= record.version:
            number = versions.order_by("-version").values_list("number", flat=True).first()
            Proposal.all_objects.filter(pk=record.pk).update(version=newest + 1, number=number)


class RestoreBudget(Restore):
    record_type, module = "budget", "budgets"
    leave = ("timeentry", "workitemservice", "expense")

    def records(self):
        # A proposed one goes and comes with its deal
        found = Budget.all_objects.filter(workspace=self.workspace, deleted_at__isnull=False)
        found = found.exclude(state=BudgetState.PROPOSED)
        if self.money.sees_all:
            return found
        return found.filter(owner=self.user) if self.money.sees_some else found.none()

    def describe(self, ids):
        rows = Budget.all_objects.filter(id__in=ids).values_list("id", "name", "client__name")
        return {budget_id: {"name": name, "detail": client} for budget_id, name, client in rows}

    def check(self, record):
        self.needs("client", _held(ClientCompany, record.client_id))

    def after(self, record, kept):
        """Its hours and expenses are free since, so they may have gone elsewhere. The rest finds its line again."""
        # The months of a retainer first, because an expense needs one that's open
        arrange_periods(record, skip_missed=True)
        links = {(link["model"], link["field"], UUID(link["value"])): link["ids"] for link in kept.links}
        lines = set(record.services.values_list("id", flat=True))
        clients, left_out = ProjectClients(self.workspace.slug), 0
        if record.project_id:
            Booking.objects.filter(service__in=lines).exclude(project=record.project_id).update(service=None)
        for (model, field, line_id), ids in links.items():
            if line_id not in lines or field != "service" or model not in ("timeentry", "workitemservice"):
                continue
            table = TimeEntry if model == "timeentry" else WorkItemService
            free = with_client(table, self.workspace.slug).filter(id__in=ids, service__isnull=True)
            found = clients.filter(free, record.client_id)
            if record.project_id:
                found = found.filter(project=record.project_id)
            found = list(found.values_list("id", flat=True))
            left_out += free.count() - len(found)
            table.objects.filter(id__in=found).update(service=line_id, updated_at=timezone.now())
        self.forget_other_work(record, clients)
        return left_out + self.place_expenses(record, links)

    def forget_other_work(self, budget, clients) -> None:
        """Work that came back with its line, and is for another client by now."""
        planned = with_client(WorkItemService, self.workspace.slug).filter(service__budget=budget)
        fine = list(clients.filter(planned, budget.client_id).values_list("id", flat=True))
        WorkItemService.objects.filter(service__budget=budget).exclude(id__in=fine).delete()

    def place_expenses(self, budget, links) -> int:
        """Through the same checks as when someone puts them on it. Those that don't fit wait without a budget."""
        line_of = {}
        for (model, field, value), ids in links.items():
            if (model, field) == ("expense", "service"):
                line_of.update(dict.fromkeys(ids, value))
        by_line = {}
        for expense_id in links.get(("expense", "budget", budget.id), ()):
            by_line.setdefault(line_of.get(expense_id), []).append(expense_id)
        saver, left_out = ExpenseSaver(self.money), 0
        for line_id, ids in by_line.items():
            free = with_all(Expense.objects.filter(id__in=ids, budget__isnull=True)).order_by("id")
            _, refused = saver.place(free, budget.id, line_id)
            left_out += len(refused)
        return left_out


class RestoreExpense(Restore):
    record_type, module = "expense", "budgets"

    def records(self):
        return expenses_for(self.money, Expense.all_objects.filter(deleted_at__isnull=False))

    def describe(self, ids):
        rows = Expense.all_objects.filter(id__in=ids).values_list("id", "text", "number")
        return {expense_id: {"name": text, "detail": number} for expense_id, text, number in rows}

    def check(self, record):
        saver = ExpenseSaver(self.money)
        if record.budget_id:
            budget = hold_budgets([record.budget_id]).get(record.budget_id)
            if budget is None:
                self.needs("budget", record.budget)
            record.budget = budget
            line = record.service if record.service_id and not record.service.deleted_at else None
            if line:
                line.budget = budget
            saver.check_month(budget, line, record.date)
        saver.check_open(record)

    def after(self, record, kept):
        if record.receipt_id:
            FileAsset.all_objects.filter(pk=record.receipt_id).update(is_deleted=False, deleted_at=None)
        return 0


class RestoreBooking(Restore):
    record_type, module = "booking", "planning"

    @cached_property
    def access(self) -> PlanAccess:
        return PlanAccess(self.user, self.workspace)

    def records(self):
        return self.access.deleted_bookings()

    def describe(self, ids):
        rows = Booking.all_objects.filter(id__in=ids).select_related("user", "placeholder", "project")
        return {
            row.id: {"name": person_name(row.user) if row.user else row.placeholder.name, "detail": row.project.name}
            for row in rows
        }

    def bring_back(self, kept, record):
        BookingSaver(self.user, self.workspace).restore(record.id)
        return 0


class DeletedRecords:
    """What one person may bring back in one workspace."""

    def __init__(self, user, workspace):
        self.user, self.workspace = user, workspace
        on = modules_on(workspace.slug)
        self.restores = {
            restore.record_type: restore(user, workspace)
            for restore in registry.load(registry.RESTORES)
            if restore.module in on
        }

    def rows(self, record_type=None) -> QuerySet[DeletedRecord]:
        """The newest first. ``record_type`` leaves out the others."""
        found = Q(pk__in=[])
        for key, restore in self.restores.items():
            if record_type in (None, key):
                found |= Q(record_type=key, record_id__in=restore.records().order_by().values("id"))
        since = timezone.now() - timedelta(days=days_to_restore())
        rows = DeletedRecord.objects.filter(found, workspace=self.workspace, created_at__gte=since)
        return rows.select_related("created_by").order_by("-created_at", "id")

    def restore(self, row_id) -> tuple[DeletedRecord, int]:
        """Bring it back, with how many things couldn't come along. The caller asked ``rows`` for it first."""
        try:
            with transaction.atomic():
                kept = DeletedRecord.objects.select_for_update(of=("self",)).get(pk=row_id)
                restore = self.restores[kept.record_type]
                record = restore.records().get(pk=kept.record_id)
                restore.check(record)
                return kept, restore.bring_back(kept, record)
        except (PortalError, DealError, CantSave, BookingError) as error:
            raise CantRestore(getattr(error, "text", "") or str(error))
