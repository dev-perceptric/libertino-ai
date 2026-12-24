# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Everything a workspace knows about one person outside the team, for when they ask to see it or to be forgotten.

A feature that keeps something about people at clients adds a ``PersonData`` to ``registry.PERSON_DATA``.
"""

# Python imports
import re
from dataclasses import dataclass
from functools import cached_property

# Django imports
from django.apps import apps
from django.db import transaction
from django.db.models import Q, TextField
from django.db.models.functions import Cast
from django.db.models.query import QuerySet
from django.utils import timezone

# Module imports
from plane.db.models import (
    AutomationRun,
    ClientContact,
    ClientWorkItem,
    CommentReaction,
    Deal,
    EmailNotificationLog,
    FileAsset,
    InvoiceEmail,
    InvoiceQuestion,
    Issue,
    IssueComment,
    IssueDescriptionVersion,
    IssueReaction,
    IssueSubscriber,
    IssueVersion,
    LastVisit,
    Notification,
    PageShareComment,
    ReportSchedule,
    ReviewRound,
    SentDocument,
    User,
    UserRecentVisit,
    WebhookLog,
    Workspace,
    WorkspaceMember,
)
from plane.utils import registry
from plane.utils.activity import record_activity
from plane.utils.client_portal import FORMER_CONTACT, PortalError, person_name

# Rows that are nothing without the person, and copies of work items from when they last touched them
THEIRS_ALONE = (
    CommentReaction,
    IssueDescriptionVersion,
    IssueReaction,
    IssueSubscriber,
    IssueVersion,
    LastVisit,
    UserRecentVisit,
)
# Where a run of a rule has names in it
RUN_TEXTS = ("record_name", "started_by", "steps", "reason")


@dataclass(frozen=True)
class Person:
    workspace: Workspace
    email: str
    # Every row about them here, deleted ones and those at other clients too
    contacts: tuple
    # Their account, once they signed in
    user: User | None

    @cached_property
    def is_colleague(self):
        """Whether they're or were on the team. What they did here is then work of the team, and stays theirs."""
        members = WorkspaceMember.all_objects.filter(workspace=self.workspace)
        return members.filter(Q(member=self.user) | Q(member__email__iexact=self.email)).exists()

    @cached_property
    def names(self):
        """What they're called in texts that were written down."""
        found = {self.email, *(contact.email for contact in self.contacts), *(row.name for row in self.contacts)}
        return sorted(filter(None, {*found, person_name(self.user)}), key=len, reverse=True)


def person_of(contact) -> Person:
    contacts = ClientContact.all_objects.filter(workspace_id=contact.workspace_id)
    same = Q(email__iexact=contact.email) | (Q(user=contact.user_id) if contact.user_id else Q())
    contacts = tuple(contacts.filter(same).select_related("company", "user").order_by("created_at"))
    user = next((row.user for row in contacts if row.user), None)
    return Person(workspace=contact.workspace, email=contact.email, contacts=contacts, user=user)


class PersonData:
    """One kind of thing that's kept about people."""

    key = ""

    def collect(self, person) -> list[dict]:
        """What there is, for the file they get. Nothing about anybody else goes in."""
        return []

    def erase(self, person) -> None:
        """Take the person out. Work they sent stays, without saying whose it was."""

    def stays(self, person) -> int:
        """How many can't be changed anymore, because they were sent or signed."""
        return 0


class ContactData(PersonData):
    key = "contact"

    def collect(self, person):
        return [
            {
                "name": row.name,
                "email": row.email,
                "company": row.company.name if row.company else None,
                "job_title": row.job_title,
                "phone": row.phone,
                "note": row.note,
                "can_approve": row.can_approve,
                "handles_invoices": row.handles_invoices,
                "added_at": row.created_at,
                "invited_at": row.invited_at,
                "joined_at": row.joined_at,
                "removed_at": row.deleted_at,
            }
            for row in person.contacts
        ]

    def erase(self, person):
        Deal.all_objects.filter(main_contact__in=person.contacts).update(main_contact=None)
        for contact in person.contacts:
            contact.delete(soft=False)


class RequestData(PersonData):
    key = "request"

    def rows(self, person):
        return ClientWorkItem.all_objects.filter(workspace=person.workspace, requested_by=person.user)

    def collect(self, person):
        if person.user is None:
            return []
        return [
            {
                "title": row.issue.name,
                "client": row.company.name,
                "form": row.request_type_name,
                "answers": [
                    {"question": answer.get("label"), "answer": answer.get("value")}
                    for answer in row.answers
                    # Files are in a list of their own
                    if answer.get("type") != "file"
                ],
                "sent_at": row.created_at,
            }
            for row in self.rows(person).select_related("issue", "company").order_by("created_at")
        ]


class CommentData(PersonData):
    key = "comment"

    def collect(self, person):
        if person.user is None:
            return []
        on_items = IssueComment.all_objects.filter(workspace=person.workspace, actor=person.user)
        on_pages = PageShareComment.all_objects.filter(workspace=person.workspace, author=person.user)
        rows = [
            *((row.issue.name, row.comment_stripped, row.created_at) for row in on_items.select_related("issue")),
            *((row.share.page.name, row.text, row.created_at) for row in on_pages.select_related("share__page")),
        ]
        return [
            {"on": name, "text": text, "written_at": written_at}
            for name, text, written_at in sorted(rows, key=lambda row: row[2])
        ]


class DecisionData(PersonData):
    key = "decision"

    def collect(self, person):
        if person.user is None:
            return []
        rows = ReviewRound.all_objects.filter(workspace=person.workspace, decided_by=person.user)
        return [
            {
                "on": row.client_item.issue.name,
                "version": row.version,
                "decision": row.decision,
                "comment": row.comment,
                "decided_at": row.decided_at,
            }
            for row in rows.select_related("client_item__issue").order_by("decided_at")
        ]


class FileData(PersonData):
    key = "file"

    def collect(self, person):
        if person.user is None:
            return []
        rows = FileAsset.all_objects.filter(workspace=person.workspace, created_by=person.user, is_uploaded=True)
        return [
            {"name": row.attributes.get("name"), "size": row.size, "added_at": row.created_at}
            for row in rows.order_by("created_at")
        ]


class ReportData(PersonData):
    """Reports that are emailed to their address."""

    key = "report"

    def rows(self, person):
        rows = ReportSchedule.all_objects.annotate(sent_to=Cast("emails", TextField()))
        rows = rows.filter(workspace=person.workspace, sent_to__icontains=person.email)
        return [row for row in rows.select_related("report") if person.email.lower() in map(str.lower, row.emails)]

    def collect(self, person):
        return [{"name": row.report.name, "every": row.every, "since": row.created_at} for row in self.rows(person)]

    def erase(self, person):
        for row in self.rows(person):
            row.emails = [email for email in row.emails if email.lower() != person.email.lower()]
            agreed = row.confirmed.get("emails", {})
            row.confirmed = {
                **row.confirmed,
                "emails": {email: names for email, names in agreed.items() if email.lower() != person.email.lower()},
            }
            row.save(update_fields=["emails", "confirmed", "updated_at"])


class DocumentData(PersonData):
    """Quotes, invoices and the like, exactly as they were sent. A business has to keep those."""

    key = "document"

    def rows(self, person):
        rows = SentDocument.all_objects.annotate(text=Cast("data", TextField()))
        rows = rows.filter(workspace=person.workspace, text__icontains=person.email).order_by("sent_at", "created_at")
        return [row for row in rows if _names(row.data, person.email)]

    def collect(self, person):
        return [{"name": row.filename, "sent_at": row.sent_at} for row in self.rows(person)]

    def stays(self, person):
        return len(self.rows(person))


class InvoiceData(PersonData):
    """Invoices that were emailed to them, and what they asked about one. The invoices themselves name their company."""

    key = "invoice"

    def rows(self, model, person):
        return model.all_objects.filter(invoice__workspace=person.workspace).order_by("created_at")

    def emails(self, person):
        return self.rows(InvoiceEmail, person).filter(email__iexact=person.email)

    def questions(self, person):
        return self.rows(InvoiceQuestion, person).filter(Q(email__iexact=person.email) | Q(contact__in=person.contacts))

    def collect(self, person):
        emails = self.emails(person).filter(sent_at__isnull=False).select_related("invoice")
        return [
            *({"number": row.invoice.number, "sent_at": row.sent_at} for row in emails),
            *(
                {"number": row.invoice.number, "question": row.text, "sent_at": row.created_at}
                for row in self.questions(person).select_related("invoice")
            ),
        ]

    def erase(self, person):
        # One that's still on its way has nowhere to go anymore
        QuerySet(InvoiceEmail).filter(pk__in=self.emails(person).filter(sent_at__isnull=True).values("pk")).delete()
        for row in self.questions(person):
            row.text = _without(row.text, person.names)
            row.name, row.email, row.contact = FORMER_CONTACT, "", None
            row.save(update_fields=["text", "name", "email", "contact", "updated_at"])
        for row in self.emails(person):
            row.message = _without(row.message, person.names)
            row.name, row.email = FORMER_CONTACT, ""
            row.save(update_fields=["message", "name", "email", "updated_at"])


class TraceData(PersonData):
    """Everything else that points to their account or says their name."""

    key = "trace"

    def erase(self, person):
        self._clean_runs(person)
        self._delete_webhook_logs(person)
        if person.user is None or person.is_colleague:
            return
        here = {"workspace": person.workspace}
        issues = Issue.all_objects.filter(**here).values("id")
        logs = EmailNotificationLog.all_objects.filter(entity_identifier__in=issues)
        logs.filter(Q(triggered_by=person.user) | Q(receiver=person.user)).delete()
        Notification.all_objects.filter(Q(triggered_by=person.user) | Q(receiver=person.user), **here).delete()
        for model in THEIRS_ALONE:
            rows = model._base_manager.filter(**here)
            for field in _links(model, null=False):
                QuerySet(model).filter(pk__in=rows.filter(**{field: person.user}).values("pk")).delete()
        for model in apps.get_app_config("db").get_models():
            if model in (SentDocument, ClientContact) or not _has_workspace(model):
                continue
            for field in _links(model, null=True):
                # Without the model's own rules: history refuses changes, and this is what the database does by
                # itself when an account is deleted
                QuerySet(model).filter(**here, **{field: person.user}).update(**{field: None})

    def _clean_runs(self, person):
        """What rules did with them or because of them: "Emailed Cleo Park"."""
        contacts = [contact.id for contact in person.contacts]
        companies = [contact.company_id for contact in person.contacts if contact.company_id]
        items = ClientWorkItem.all_objects.filter(company__in=companies)
        records = [*contacts, *items.values_list("issue_id", flat=True)]
        records += ReviewRound.all_objects.filter(client_item__in=items).values_list("id", flat=True)
        runs = AutomationRun.all_objects.filter(workspace=person.workspace)
        for run in runs.filter(Q(record_id__in=records) | Q(client__in=companies)):
            for field in RUN_TEXTS:
                setattr(run, field, _without(getattr(run, field), person.names))
            run.save(update_fields=[*RUN_TEXTS, "updated_at"])
        Notification.all_objects.filter(
            workspace=person.workspace, entity_name=ClientContact.RECORD_TYPE, entity_identifier__in=contacts
        ).delete()

    def _delete_webhook_logs(self, person):
        """Copies of what went to webhooks. They're only kept for a few days, to see why a message didn't arrive."""
        about = [str(contact.id) for contact in person.contacts]
        if not person.is_colleague:
            about += [str(person.user.id)] if person.user else []
            about.append(person.email)
        found = Q()
        for word in about:
            found |= Q(request_body__icontains=word)
        logs = WebhookLog.all_objects.filter(found, workspace=person.workspace).values_list("id", "request_body")
        gone = [log_id for log_id, body in logs if any(_names(body, word) for word in about)]
        WebhookLog.all_objects.filter(id__in=gone).delete()


def _has_workspace(model):
    return any(field.name == "workspace" for field in model._meta.fields)


def _links(model, *, null):
    """The columns that point to an account."""
    fields = model._meta.fields
    return [field.name for field in fields if field.remote_field and field.related_model is User and field.null is null]


def _whole(name):
    """Finds a name that stands on its own: an "Al" stays out of "Also", and ann@x.com out of jo.ann@x.com."""
    if "@" in name:
        return re.compile(rf"(?<![\w.+-]){re.escape(name)}(?![\w-]|\.\w)", re.IGNORECASE)
    return re.compile(rf"(?<!\w){re.escape(name)}(?!\w)")


def _names(value, name):
    """Whether this name or address is somewhere in a text, a list or the values of a dict."""
    if isinstance(value, dict):
        return any(_names(row, name) for row in value.values())
    if isinstance(value, list):
        return any(_names(row, name) for row in value)
    return isinstance(value, str) and _whole(name).search(value) is not None


def _without(value, names):
    if isinstance(value, dict):
        return {key: _without(row, names) for key, row in value.items()}
    if isinstance(value, list):
        return [_without(row, names) for row in value]
    if isinstance(value, str):
        for name in names:
            value = _whole(name).sub(FORMER_CONTACT, value)
    return value


def _parts():
    return [part() for part in registry.load(registry.PERSON_DATA)]


def export_person(person) -> dict:
    parts = {part.key: part.collect(person) for part in _parts()}
    return {
        "email": person.email,
        "workspace": person.workspace.name,
        "exported_at": timezone.now(),
        **{key: rows for key, rows in parts.items() if rows},
    }


def what_goes(person) -> dict:
    """What someone agrees to before a person is removed."""
    parts = _parts()
    counts = {part.key: len(part.collect(person)) for part in parts if part.key in ("comment", "request")}
    stays = [{"kind": part.key, "count": part.stays(person)} for part in parts]
    return {
        "contacts": len(person.contacts),
        "comments": 0 if person.is_colleague else counts["comment"],
        "requests": 0 if person.is_colleague else counts["request"],
        "stays": [row for row in stays if row["count"]],
        "is_colleague": person.is_colleague,
    }


@transaction.atomic
def remove_person(person, *, by, email) -> None:
    """Forget someone, for good. ``email`` is their address, typed once more by whoever does it."""
    if email.strip().lower() != person.email.lower():
        raise PortalError(f"Type {person.email} to remove this person.", field="email")
    # The history says that it happened, and never to whom
    companies = {contact.company_id: contact.company for contact in person.contacts if contact.company}
    for record in companies.values() or person.contacts[:1]:
        record_activity(record, "person_removed", actor=by)
    # The contacts go last, because the others look at them
    for part in reversed(_parts()):
        part.erase(person)
