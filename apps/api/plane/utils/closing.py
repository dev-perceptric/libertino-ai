# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Closing a project, archiving a client, and what keeps either of them from being deleted."""

# Django imports
from django.db import transaction
from django.db.models import Q
from django.utils import timezone

# Third party imports
from rest_framework.exceptions import ValidationError

# Module imports
from plane.app.permissions import ROLE
from plane.db.models import (
    BulkChange,
    BulkChangeKind,
    BulkChangeState,
    ClientCompany,
    ClientWorkItem,
    IntakeIssue,
    Issue,
    Project,
    ProjectClosing,
    ProjectMember,
    ReviewRound,
    State,
    StateGroup,
    TimeEntry,
    Timer,
    UserFavorite,
)
from plane.db.models.intake import IntakeIssueStatus
from plane.utils import registry
from plane.utils.activity import record_activity
from plane.utils.bulk_changes import StillRunning, start_bulk_change, undo_bulk_change
from plane.utils.client_portal import person_name
from plane.utils.client_sharing import can_open_again
from plane.utils.kept_rows import keep_rows, kept_row, put_back
from plane.utils.repeating_rules import skip_archived_time
from plane.utils.time_tracking import ProjectClients, entries_with_client, is_workspace_admin, with_client

# Why it can't be deleted, by the key of a check. The first one that applies is the one to show
CANT_DELETE = {
    "hours": {
        Project: "This project has hours on it, so it can't be deleted. "
        "Close it instead: the hours stay, and it leaves your list.",
        ClientCompany: "This client has hours, so they can't be deleted. "
        "Archive them instead: the hours stay, and their people lose access.",
    },
    "budgets": {
        Project: "This project has budgets, so it can't be deleted. "
        "Close it instead: the budgets stay, and it leaves your list.",
        ClientCompany: "This client has budgets, so they can't be deleted. "
        "Archive them instead: the budgets stay, and their people lose access.",
    },
    "deals": {
        ClientCompany: "This client has deals, so they can't be deleted. "
        "Archive them instead: the deals stay, and their people lose access.",
    },
    "invoices": {
        ClientCompany: "This client has invoices, so they can't be deleted. Archive them instead.",
    },
    "timers": {
        Project: "Someone still has a timer on this project, so it can't be deleted. "
        "Ask them to save or discard it first, or close the project instead.",
        ClientCompany: "Someone still has a timer on work for this client, so they can't be deleted. "
        "Ask them to save or discard it first, or archive the client instead.",
    },
}
# Without the suggestion to close or archive it
CANT_DELETE_ARCHIVED = {
    "hours": {
        Project: "This project has hours on it, so it can't be deleted. It stays with your archived projects.",
        ClientCompany: "This client has hours, so they can't be deleted. They stay with your archived clients.",
    },
    "budgets": {
        Project: "This project has budgets, so it can't be deleted. It stays with your archived projects.",
        ClientCompany: "This client has budgets, so they can't be deleted. They stay with your archived clients.",
    },
    "deals": {
        ClientCompany: "This client has deals, so they can't be deleted. They stay with your archived clients.",
    },
    "invoices": {
        ClientCompany: "This client has invoices, so they can't be deleted. They stay with your archived clients.",
    },
    "timers": {
        Project: "Someone still has a timer on this project, so it can't be deleted. "
        "Ask them to save or discard it first.",
        ClientCompany: "Someone still has a timer on work for this client, so they can't be deleted. "
        "Ask them to save or discard it first.",
    },
}


class ClosingError(Exception):
    """Why a project can't be closed or opened again, with the status to answer with."""

    def __init__(self, message, status=409):
        super().__init__(message)
        self.status = status


class AlreadyClosed(ClosingError):
    pass


class AlreadyOpen(ClosingError):
    def __init__(self):
        super().__init__("This project is already open.")


class CantDelete(Exception):
    def __init__(self, record, blocked_by):
        texts = CANT_DELETE_ARCHIVED if record.archived_at else CANT_DELETE
        super().__init__(next(texts[key] for key in [*blocked_by, "hours"] if key in texts)[type(record)])
        self.payload = {"error": str(self), "blocked_by": blocked_by}


class CloseCheck:
    """Something that can still be open in a project or at a client, or that keeps them from being deleted."""

    key = ""
    # What it knows how to count. Other records are left out
    records = (Project,)
    blocks_delete = False
    # Listed when someone closes a project
    asks_on_close = True

    @property
    def can_resolve(self):
        """Whether closing can take care of it: a check that can has its own ``resolve``."""
        return type(self).resolve is not CloseCheck.resolve

    @property
    def text_key(self):
        return f"project_closing.open.{self.key}"

    def count(self, record, reader):
        return 0

    def url(self, record):
        return f"/{record.workspace.slug}/projects/{record.id}/overview/"

    def resolve(self, record, actor):
        """Take care of it. Whatever this returns is saved as JSON and given to ``reopen``."""

    def reopen(self, record, kept, actor):
        """Put back what ``resolve`` changed. Only called when it ran."""


class OpenWork(CloseCheck):
    key = "work_items"

    def items(self, project):
        # Not ``issue_objects``: that leaves out everything in an archived project
        return (
            Issue.objects.filter(project=project, archived_at__isnull=True, is_draft=False)
            .exclude(state__group__in=["completed", "cancelled", "triage"])
            .order_by("sequence_id")
        )

    def count(self, record, reader):
        return self.items(record).count()

    def url(self, record):
        return f"/{record.workspace.slug}/projects/{record.id}/issues/"

    def resolve(self, record, actor):
        """Mark the open work as done, through a bulk change that opening the project again undoes."""
        issues = list(self.items(record).select_related("project"))
        if not issues:
            return None
        state = State.objects.filter(project=record, group=StateGroup.COMPLETED.value).order_by("sequence").first()
        if state is None:
            raise ClosingError("This project has no state for finished work. Add one, then close it.")
        change = start_bulk_change(
            workspace=record.workspace,
            actor=actor,
            kind=BulkChangeKind.SET,
            request={"values": {"state_id": str(state.id)}, "closing_project": str(record.id)},
            issues=issues,
            skipped=[],
        )
        if change.state == BulkChangeState.FAILED:
            raise ClosingError("We couldn't mark the open work as done. Try again.")
        return str(change.id)

    def reopen(self, record, kept, actor):
        change = BulkChange.objects.filter(pk=kept).first()
        if change is None:
            return
        try:
            undo_bulk_change(change, actor=actor, within_time=False)
        except StillRunning:
            raise ClosingError("We're still marking its work as done. Try again in a moment.")


class OpenReviews(CloseCheck):
    """Versions a client hasn't answered yet."""

    key = "reviews"

    def rounds(self, project):
        return ReviewRound.objects.filter(
            project=project,
            decision="",
            client_item__deleted_at__isnull=True,
            client_item__issue__deleted_at__isnull=True,
        )

    def count(self, record, reader):
        return self.rounds(record).count()

    def resolve(self, record, actor):
        # Locked, so an answer that comes in right now is either counted or waits for this
        rounds = list(self.rounds(record).select_for_update(of=("self",)).select_related("client_item"))
        kept = [
            {"company_id": str(review.client_item.company_id), "row": row}
            for review, row in zip(rounds, keep_rows(rounds))
        ]
        ReviewRound.objects.filter(id__in=[review.id for review in rounds]).update(deleted_at=timezone.now())
        return kept

    def reopen(self, record, kept, actor):
        for saved in kept:
            review = kept_row(saved["row"])
            if review and can_open_again(review, company_id=saved["company_id"]):
                put_back(review)


class WaitingRequests(CloseCheck):
    """Requests of clients nobody accepted or declined yet. Someone has to answer each of them."""

    key = "requests"

    def count(self, record, reader):
        requests = ClientWorkItem.objects.filter(project=record, is_request=True)
        return IntakeIssue.objects.filter(
            project=record,
            status__in=[IntakeIssueStatus.PENDING, IntakeIssueStatus.SNOOZED],
            issue__deleted_at__isnull=True,
            issue_id__in=requests.values("issue_id"),
        ).count()

    def url(self, record):
        return f"/{record.workspace.slug}/projects/{record.id}/intake/"


class LoggedHours(CloseCheck):
    key = "hours"
    records = (Project, ClientCompany)
    blocks_delete = True
    asks_on_close = False

    def count(self, record, reader=None):
        if isinstance(record, Project):
            return TimeEntry.objects.filter(project=record).count()
        slug = record.workspace.slug
        return ProjectClients(slug).filter(entries_with_client(slug), record.id).count()


class OpenTimers(CloseCheck):
    """Time that isn't saved yet. It would be gone along with the project."""

    key = "timers"
    records = (Project, ClientCompany)
    blocks_delete = True
    asks_on_close = False

    def count(self, record, reader=None):
        # The timer of a deleted work item can't be saved anymore. One without a work item can
        can_be_saved = Q(issue__isnull=True) | Q(issue__deleted_at__isnull=True)
        if isinstance(record, Project):
            return Timer.objects.filter(can_be_saved, project=record).count()
        slug = record.workspace.slug
        timers = with_client(Timer, slug).filter(can_be_saved)
        return ProjectClients(slug).filter(timers, record.id).count()


class ClientDeals(CloseCheck):
    """What was talked about with a client, won or not. Deals on nobody's list would be hard to find again."""

    key = "deals"
    records = (ClientCompany,)
    blocks_delete = True
    asks_on_close = False

    def count(self, record, reader=None):
        return record.deals.count()


def close_checks():
    return [check() for check in registry.load(registry.CLOSE_CHECKS)]


def blocked_by(record, reader=None):
    """The keys of the checks that keep this record from being deleted."""
    return [
        check.key
        for check in close_checks()
        if check.blocks_delete and isinstance(record, check.records) and check.count(record, reader)
    ]


def lock(record):
    """Hold the record, and wait for hours that are being saved right now.

    Saving hours holds their project for a moment, so the projects of a client are locked too.
    """
    if isinstance(record, ClientCompany):
        projects = Project.objects.filter(
            Q(id__in=record.company_projects.values("project_id")) | Q(id__in=record.client_items.values("project_id"))
        )
        list(projects.select_for_update().order_by("id").values_list("id"))
    return type(record).objects.select_for_update().get(pk=record.pk)


def delete_record(record, *, reader=None, before=None, delete=None):
    """Delete a project or client, unless something has to stay. ``before`` removes what goes along with it.

    ``delete`` does it in place of the record itself, for what can come back.
    """
    with transaction.atomic():
        lock(record)
        keys = blocked_by(record, reader)
        if keys:
            raise CantDelete(record, keys)
        if before:
            before()
        (delete or record.delete)()


def is_lead(user, project):
    """Whether this person decides about the project: an admin of the project or of the workspace."""
    return (
        is_workspace_admin(user, project.workspace.slug)
        or ProjectMember.objects.filter(member=user, project=project, role=ROLE.ADMIN.value, is_active=True).exists()
    )


def open_closing(project):
    return ProjectClosing.objects.filter(project=project, reopened_at__isnull=True).first()


def open_things(record, reader):
    """What is still open, for whoever closes the record."""
    rows = [
        {
            "key": check.key,
            "text_key": check.text_key,
            "count": check.count(record, reader),
            "url": check.url(record),
            "can_resolve": check.can_resolve,
        }
        for check in close_checks()
        if check.asks_on_close and isinstance(record, check.records)
    ]
    return [row for row in rows if row["count"]]


def refuse_new_work(project):
    """Nobody would find new work in a closed project."""
    if project.archived_at:
        raise ValidationError({"error": "This project is closed. Open it again to add work."})


def archive(project):
    """Returns the favorites it takes away, for ``bring_back_favorites``."""
    project.archived_at = timezone.now()
    project.save()
    favorites = UserFavorite.objects.filter(workspace_id=project.workspace_id, project=project)
    kept = keep_rows(favorites)
    favorites.delete()
    return kept


def bring_back_favorites(kept):
    for data in kept:
        favorite = kept_row(data)
        if (
            favorite
            and not UserFavorite.objects.filter(
                user_id=favorite.user_id,
                entity_type=favorite.entity_type,
                entity_identifier=favorite.entity_identifier,
            ).exists()
        ):
            put_back(favorite)


def close_project(project, *, actor, client_keeps_access=True, resolve=()):
    """Archive a project, save what its clients keep, and take care of the open things in ``resolve``."""
    checks = {check.key: check for check in close_checks() if check.asks_on_close and check.can_resolve}
    if not isinstance(resolve, (list, tuple)) or any(not isinstance(key, str) or key not in checks for key in resolve):
        raise ClosingError("Pick something from the list.", status=400)
    with transaction.atomic():
        project = lock(project)
        closing = open_closing(project)
        if closing:
            raise AlreadyClosed(f"{person_name(closing.closed_by) or 'Someone'} already closed this project.")
        closing = ProjectClosing.objects.create(
            project=project, closed_by=actor, client_keeps_access=client_keeps_access
        )
        for key in dict.fromkeys(resolve):
            closing.kept[key] = checks[key].resolve(project, actor)
        closing.kept["favorites"] = archive(project)
        closing.save(update_fields=["kept"])
        record_activity(project, "closed", actor=actor)
    return closing


def reopen_project(project, *, actor):
    """Take a project out of the archive and put back what closing it changed."""
    with transaction.atomic():
        project = lock(project)
        if project.archived_at is None:
            raise AlreadyOpen()
        closing = open_closing(project)
        if closing:
            # What a lead closed, only a lead opens. A client may have lost access to it on purpose
            if not is_lead(actor, project):
                raise ClosingError("Only a project admin can open a closed project again.", status=403)
            closing.reopened_at = timezone.now()
            closing.reopened_by = actor
            closing.save(update_fields=["reopened_at", "reopened_by"])
        archived_at, project.archived_at = project.archived_at, None
        project.save()
        skip_archived_time(project, archived_at)
        if closing:
            for check in close_checks():
                if check.key in closing.kept:
                    check.reopen(project, closing.kept[check.key], actor)
            bring_back_favorites(closing.kept.get("favorites", []))
        record_activity(project, "reopened", actor=actor)
    return closing


def closing_data(project, reader):
    closing = open_closing(project) if project.archived_at else None
    closed = {
        "is_closed": project.archived_at is not None,
        "closed_at": closing.closed_at if closing else project.archived_at,
        "closed_by": person_name(closing.closed_by) if closing else "",
    }
    if not is_lead(reader, project):
        # Enough to know who to ask
        return {
            **closed,
            "client_keeps_access": None,
            "clients": [],
            "open": [],
            "can_delete": False,
            "blocked_by": [],
        }
    keeps_it = blocked_by(project, reader)
    clients = ClientCompany.objects.filter(
        company_projects__project=project, company_projects__deleted_at__isnull=True
    ).distinct()
    return {
        **closed,
        # Empty for a project that was only archived: nobody chose yet
        "client_keeps_access": closing.client_keeps_access if closing else None,
        "clients": [{"id": str(client.id), "name": client.name} for client in clients],
        "open": open_things(project, reader),
        "can_delete": not keeps_it,
        "blocked_by": keeps_it,
    }
