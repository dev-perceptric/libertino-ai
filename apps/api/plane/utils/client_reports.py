# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Reports for clients: who may make, change and publish them, and what happens then."""

# Python imports
from dataclasses import dataclass, field
from datetime import date, timedelta

# Django imports
from django.db import transaction
from django.db.models import Q
from django.utils import timezone

# Third party imports
from rest_framework import status

# Module imports
from plane.app.permissions import ROLE
from plane.bgtasks.client_report_task import store_client_report
from plane.db.models import (
    Budget,
    BudgetState,
    ClientCompany,
    ClientContact,
    ClientReport,
    ClientReportSettings,
    ClientReportState,
    ClientStage,
    RecordActivity,
)
from plane.utils.activity import Change, record_activity
from plane.utils.api import person_data, person_ref
from plane.utils.approvals import Approvers
from plane.utils.budget_periods import today_in
from plane.utils.client_portal import person_name
from plane.utils.client_report_content import PARTS, Contents, copies_of, gather, seen_of, things_in
from plane.utils.clients import clients_for
from plane.utils.money import Money
from plane.utils.person_data import PersonData
from plane.utils.reporting.periods import add_months

MAX_TEXT = 5000
# Someone who writes for an hour is one line in the history
SAME_CHANGE = timedelta(hours=1)
STAYS_AS_IT_IS = "This report is published, so it stays as it is. Make a new version to put something right."
NOT_IN_IT = "Part of this isn't in the report anymore. Reload the page and try again."


class ReportProblem(Exception):
    """Why something can't happen to a report, and what the answer says about it."""

    def __init__(self, message, status_code=status.HTTP_400_BAD_REQUEST, **extra):
        super().__init__(message)
        self.payload, self.status = {**extra, "error": message}, status_code


class AlreadyThere(ReportProblem):
    def __init__(self, report, message="There's already a report for this period."):
        super().__init__(message, status.HTTP_409_CONFLICT, code="exists", id=str(report.id))


class Published(ReportProblem):
    def __init__(self, message=STAYS_AS_IT_IS):
        super().__init__(message, status.HTTP_409_CONFLICT, code="published")


class Changed(ReportProblem):
    """Someone, or something, changed it since it was opened. The answer has it as it is now."""

    def __init__(self, report, message="Someone else changed this report. Check it, and try again."):
        super().__init__(message, status.HTTP_409_CONFLICT, code="changed")
        self.report = report


@dataclass(frozen=True)
class Scope:
    """What someone's report about a client covers."""

    client: ClientCompany
    is_whole_client: bool
    budget_ids: list[str] = field(default_factory=list)


# Making one


def report_scopes(user, slug, **only) -> list[Scope]:
    """The clients this person can make a report for, by name. An admin's covers all of it, a member's the budgets
    they own, see ``ClientReport.budgets_of``."""
    money = Money(user, slug)
    if not money.sees_some:
        return []
    clients = ClientCompany.objects.filter(
        workspace__slug=slug, archived_at__isnull=True, stage=ClientStage.CLIENT, **only
    )
    if money.is_admin:
        return [Scope(client, True) for client in clients.order_by("name")]
    owned = {}
    budgets = ClientReport.budgets_of(user, slug)
    for client_id, budget_id in budgets.order_by("created_at", "id").values_list("client_id", "id"):
        owned.setdefault(client_id, []).append(str(budget_id))
    return [Scope(client, False, owned[client.id]) for client in clients.filter(pk__in=owned).order_by("name")]


def scope_for(user, slug, client_id) -> Scope:
    client = clients_for(user, slug).filter(pk=client_id).first()
    if client is None:
        raise ReportProblem("There's no client here that you can open.", status.HTTP_404_NOT_FOUND)
    if client.archived_at:
        raise ReportProblem("Bring this client back first.")
    if client.stage != ClientStage.CLIENT:
        raise ReportProblem("This client is still a lead.")
    scope = next(iter(report_scopes(user, slug, pk=client.pk)), None)
    if scope is None:
        message = "You can make a report about budgets you own, in projects you're on. Ask an admin for this one."
        raise ReportProblem(message, status.HTTP_403_FORBIDDEN)
    return scope


def in_charge(client) -> list[tuple[Scope, object]]:
    """Who can make a report for this client, admins first, with what theirs covers."""
    owners = set(Budget.objects.filter(client=client).values_list("owner_id", flat=True))
    found = []
    team = Approvers(client.workspace.slug).members.values()
    for row in sorted(team, key=lambda row: row.role != ROLE.ADMIN.value):
        if row.role != ROLE.ADMIN.value and row.member_id not in owners:
            continue
        found += [(scope, row.member) for scope in report_scopes(row.member, client.workspace.slug, pk=client.pk)]
    return found


def who_hears(settings) -> tuple[Scope | None, object]:
    """The person who was picked. When nobody was, or they can't make it anymore, the first admin."""
    people = in_charge(settings.client)
    picked = next((found for found in people if found[1].id == settings.person_id), None)
    return picked or next(iter(people), (None, None))


def save_settings(client, data: dict) -> ClientReportSettings:
    """``data`` has what changes: ``makes_drafts`` or ``person_id``."""
    person_id = data.get("person_id")
    if person_id and person_id not in {person.id for _, person in in_charge(client)}:
        raise ReportProblem("Pick an admin, or someone who's in charge of a budget for this client.", field="person_id")
    row, _ = ClientReportSettings.objects.update_or_create(
        client=client, defaults=data, create_defaults={**data, "workspace_id": client.workspace_id}
    )
    return row


def settings_data(client) -> dict:
    row = ClientReportSettings.objects.filter(client=client).first()
    people = [person for _, person in in_charge(client)]
    is_there = row is not None and row.person_id in {person.id for person in people}
    return {
        "makes_drafts": bool(row and row.makes_drafts),
        "person_id": str(row.person_id) if is_there else None,
        "people": [person_data(person) for person in people],
    }


def check_period(workspace, first_day: date, last_day: date):
    if last_day < first_day:
        raise ReportProblem("Pick a last day that's after the first.", field="last_day")
    if last_day >= add_months(first_day, 12):
        raise ReportProblem("Pick a year at most.", field="last_day")
    if first_day > today_in(workspace):
        raise ReportProblem("This period hasn't started yet.", field="first_day")


def make_report(scope: Scope, first_day: date, last_day: date, *, by, is_by_itself=False) -> ClientReport:
    """``by`` is who writes it. One period has one report about a whole client, and one for each lead."""
    with transaction.atomic():
        client = ClientCompany.objects.select_for_update(no_key=True).get(pk=scope.client.pk)
        there = same_reports(scope, first_day, last_day, by).order_by("-version", "-created_at").first()
        if there:
            raise AlreadyThere(there)
        report = ClientReport.objects.create(
            workspace_id=client.workspace_id,
            client=client,
            first_day=first_day,
            last_day=last_day,
            is_whole_client=scope.is_whole_client,
            budget_ids=scope.budget_ids,
            parts=[{"key": key, "is_hidden": False} for key in PARTS],
            owner=by,
            is_by_itself=is_by_itself,
        )
        record_activity(report, "created", actor=None if is_by_itself else by)
    return report


def same_reports(scope, first_day, last_day, by):
    reports = ClientReport.objects.filter(client=scope.client, first_day=first_day, last_day=last_day)
    if scope.is_whole_client:
        return reports.filter(is_whole_client=True)
    # A report about budgets that someone else has now isn't theirs anymore, and they can't open it
    return ClientReport.readable_by(by, scope.client.workspace.slug).filter(pk__in=reports, is_whole_client=False)


def had_report(scope, first_day, last_day, by) -> bool:
    """Whether the report that ``by`` would make was ever there, also when it was deleted. One about other budgets, or
    about the whole client when this isn't, is another report."""
    reports = ClientReport.all_objects.filter(client=scope.client, first_day=first_day, last_day=last_day)
    if scope.is_whole_client:
        return reports.filter(is_whole_client=True).exists()
    about = Q(budget_ids__contained_by=scope.budget_ids) & ~Q(budget_ids=[])
    return reports.filter(Q(owner=by) | about, is_whole_client=False).exists()


# Writing in one


def locked(report_id) -> ClientReport:
    reports = ClientReport.objects.select_for_update(no_key=True, of=("self",))
    report = reports.select_related("client", "workspace").filter(pk=report_id).first()
    if report is None:
        raise ReportProblem("This report was deleted.", status.HTTP_404_NOT_FOUND)
    return report


def save_report(report_id, data: dict, *, by) -> ClientReport:
    """``data`` has ``edit``, the version of the draft that was open, and what changes: text, parts or hidden."""
    with transaction.atomic():
        report = locked(report_id)
        if report.state == ClientReportState.PUBLISHED:
            raise Published()
        if data["edit"] != report.edit:
            raise Changed(report)
        new = {name: data[name] for name in ("text", "parts", "hidden") if name in data}
        if "parts" in new and sorted(part["key"] for part in new["parts"]) != sorted(PARTS):
            raise ReportProblem(NOT_IN_IT)
        # Something that's gone since stays hidden, so it doesn't come back in the client's copy
        if set(new.get("hidden", ())) - set(report.hidden) - things_in(gather(report)):
            raise ReportProblem(NOT_IN_IT)
        changed = [name for name, value in new.items() if getattr(report, name) != value]
        if not changed:
            return report
        for name in changed:
            setattr(report, name, new[name])
        report.edit += 1
        report.save(update_fields=[*changed, "edit", "updated_at"])
        note_change(report, ["text" if name == "text" else "parts" for name in changed], by)
    return report


def note_change(report, fields, by):
    """What was written stays out of the history, because that goes to other apps too."""
    known = RecordActivity.objects.filter(
        **{"record_type": report.RECORD_TYPE, "record_id": report.id, "verb": "updated", "actor": by},
        created_at__gt=timezone.now() - SAME_CHANGE,
    )
    new = [name for name in dict.fromkeys(fields) if name not in set(known.values_list("field", flat=True))]
    record_activity(report, "updated", actor=by, changes=[Change(name, None, None) for name in new])


def delete_report(report_id, *, by):
    with transaction.atomic():
        report = locked(report_id)
        if report.state == ClientReportState.PUBLISHED:
            raise Published()
        record_activity(report, "deleted", actor=by)
        report.delete()


# Sending one


def publish(report_id, *, by, edit, seen) -> ClientReport:
    """Freeze both copies. From here on nothing in them changes. The PDFs and the emails follow by themselves."""
    with transaction.atomic():
        report = locked(report_id)
        if report.state == ClientReportState.PUBLISHED:
            raise Published(f"{person_name(report.published_by) or 'Someone'} already published this.")
        if report.client.archived_at:
            raise ReportProblem("Bring this client back first.")
        if edit != report.edit:
            raise Changed(report)
        found = gather(report)
        if seen != seen_of(found):
            raise Changed(report, "Something changed while you were writing. Check it, and publish again.")
        report.content, report.plain_content = copies_of(found)
        if not report.content["parts"] and not report.text.strip():
            raise ReportProblem("There's nothing in this report yet. Write something, or show a part.")
        report.state = ClientReportState.PUBLISHED
        report.published_at, report.published_by = timezone.now(), by
        report.save(update_fields=["content", "plain_content", "state", "published_at", "published_by", "updated_at"])
        record_activity(report, "published", actor=by)
        transaction.on_commit(lambda: store_client_report.delay(str(report.id)), robust=True)
    return report


def correct(report_id, *, by) -> ClientReport:
    """A draft of the next version. Until that's published the client keeps reading this one."""
    with transaction.atomic():
        report = locked(report_id)
        if report.state != ClientReportState.PUBLISHED:
            raise ReportProblem("This one is still a draft. Change it as it is.")
        newer = report.replaced_by.first()
        if newer:
            raise AlreadyThere(newer, "There's already a newer version of this report.")
        same = ("workspace", "client", "first_day", "last_day", "is_whole_client", "budget_ids", "text", "parts")
        new = ClientReport.objects.create(
            **{name: getattr(report, name) for name in (*same, "hidden")},
            version=report.version + 1,
            replaces=report,
            owner=by,
        )
        record_activity(new, "created", actor=by)
    return new


# Reading one


def readers_of(report) -> list[dict]:
    """Everyone at the client who joined the portal, and whether they get the copy with amounts."""
    contacts = ClientContact.objects.filter(
        company=report.client_id, invited_at__isnull=False, user__isnull=False, user__is_active=True
    ).select_related("user")
    people = {}
    for contact in contacts.order_by("created_at"):
        # One person can be on the list with two addresses
        row = people.setdefault(contact.user_id, {"name": person_name(contact.user), "sees_amounts": False})
        row["sees_amounts"] |= contact.handles_invoices
    return sorted(people.values(), key=lambda row: row["name"].casefold())


def with_related(reports):
    return reports.select_related("client", "workspace", "owner", "published_by").prefetch_related("replaced_by")


def report_row(report) -> dict:
    newer = next(iter(report.replaced_by.all()), None)
    return {
        "id": str(report.id),
        "client_id": str(report.client_id),
        "client_name": report.client.name,
        "first_day": report.first_day.isoformat(),
        "last_day": report.last_day.isoformat(),
        "version": report.version,
        "state": str(report.state),
        "is_whole_client": report.is_whole_client,
        "is_by_itself": report.is_by_itself,
        "owner": person_ref(report.owner),
        "replaced_by": str(newer.id) if newer else None,
        "published_at": report.published_at,
        "published_by": person_ref(report.published_by),
        "created_at": report.created_at,
    }


def report_data(report) -> dict:
    """One report for the team. A draft is worked out now, a published one is what went out."""
    is_draft = report.state == ClientReportState.DRAFT
    content = gather(report) if is_draft else report.content
    return {
        **report_row(report),
        "edit": report.edit,
        "text": report.text,
        "parts": report.parts,
        "hidden": report.hidden,
        "content": content,
        "seen": seen_of(content) if is_draft else "",
        "waiting_minutes": Contents(report).waiting_minutes() if is_draft else 0,
        "replaces": str(report.replaces_id) if report.replaces_id else None,
        "readers": readers_of(report),
        "has_pdf": bool(report.document_id and report.plain_document_id),
    }


class ClientReportData(PersonData):
    """Reports that were emailed to them."""

    key = "client_report"

    def rows(self, person):
        reports = ClientReport.all_objects.filter(workspace=person.workspace)
        for contact in person.contacts:
            yield from (
                (str(contact.id), report)
                for report in reports.filter(emailed__contains=[str(contact.id)]).select_related("client")
            )

    def collect(self, person):
        return [
            {
                "client": report.client.name,
                "first_day": report.first_day,
                "last_day": report.last_day,
                "sent_at": report.published_at,
            }
            for _, report in self.rows(person)
        ]

    def erase(self, person):
        for contact_id, report in self.rows(person):
            left = [known for known in report.emailed if known != contact_id]
            ClientReport.all_objects.filter(pk=report.pk).update(emailed=left)
