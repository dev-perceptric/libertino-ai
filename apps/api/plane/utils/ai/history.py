# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""What AI suggested, and the mark that stays when someone used it."""

# Django imports
from django.db import transaction
from django.db.models import Q
from django.http import Http404
from django.utils import timezone

# Module imports
from plane.db.models import AIAction, Issue, IssueActivity, IssueComment, Page, ProjectUpdate
from plane.utils.time_tracking import team_project_ids

COMMENT, WORK_ITEM, PAGE, PROJECT_UPDATE = RECORD_TYPES = ("comment", "work_item", "page", "project_update")


def save_action(settings, user, feature, kind, suggestion, **fields):
    return AIAction.objects.create(
        workspace=settings.workspace, person=user, feature=feature, kind=kind, suggestion=suggestion, **fields
    )


def _records(record_type, project_ids, user):
    """The records of this type that someone on the team of these projects can open."""
    if record_type == COMMENT:
        return IssueComment.objects.filter(project_id__in=project_ids)
    if record_type == WORK_ITEM:
        return Issue.objects.filter(project_id__in=project_ids)
    if record_type == PROJECT_UPDATE:
        return ProjectUpdate.objects.filter(project_id__in=project_ids)
    return Page.objects.filter(
        Q(owned_by=user) | Q(access=0),
        project_pages__project_id__in=project_ids,
        project_pages__deleted_at__isnull=True,
    ).distinct()


def accept(action, record_type, record_id, user, slug):
    """Remember where a suggestion went. Doing it again changes nothing."""
    project_ids = team_project_ids(user, slug) & {action.project_id}
    record = _records(record_type, project_ids, user).filter(pk=record_id).first()
    # A mark says "checked by" the person, so it only goes on what they wrote themselves
    is_theirs = {
        COMMENT: lambda: record.actor_id == user.id,
        PROJECT_UPDATE: lambda: record.author_id == user.id,
    }.get(record_type, lambda: True)
    if record is None or not is_theirs():
        raise Http404
    with transaction.atomic():
        is_first = AIAction.objects.filter(pk=action.pk, accepted_at__isnull=True).update(
            accepted_at=timezone.now(), record_type=record_type, record_id=record.pk
        )
        if is_first and record_type == COMMENT:
            add_to_history(record.issue, user, "comment")
        elif is_first and record_type == WORK_ITEM:
            add_to_history(record, user, "description")


def add_to_history(issue, user, what):
    IssueActivity.objects.create(
        issue=issue,
        project_id=issue.project_id,
        actor=user,
        verb="updated",
        field="ai",
        new_value=what,
        comment="used AI help",
        epoch=timezone.now().timestamp(),
    )


def accepted(record_type, record_ids):
    """What AI helped with on these records, the newest first."""
    return AIAction.objects.filter(
        record_type=record_type, record_id__in=record_ids, accepted_at__isnull=False
    ).order_by("-accepted_at", "id")


def marks(record_type, record_id, user, slug):
    if not _records(record_type, team_project_ids(user, slug), user).filter(pk=record_id).exists():
        raise Http404
    return accepted(record_type, [record_id]).filter(workspace__slug=slug)
