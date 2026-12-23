# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

# Python imports
from datetime import timedelta

# Django imports
from django.conf import settings
from django.db import connection, models, transaction
from django.db.models import Q
from django.utils import timezone

# Module imports
from .base import BaseModel
from .project import Project, ProjectBaseModel


def hold_project(project_id):
    """Keep a project from being deleted until the transaction ends. Raises when it's gone already.

    A plain foreign key is only checked at the end of the transaction, which is too late to be seen by a
    delete that counts the hours. Others can hold the same project at the same time.
    """
    with connection.cursor() as cursor:
        cursor.execute("SELECT 1 FROM projects WHERE id = %s AND deleted_at IS NULL FOR KEY SHARE", [str(project_id)])
        if cursor.fetchone() is None:
            raise Project.DoesNotExist("This project was deleted.")


def hold_projects(project_ids):
    """``hold_project`` for several, always in the same order. Those that are gone already are left out."""
    with connection.cursor() as cursor:
        cursor.execute(
            "SELECT 1 FROM projects WHERE id = ANY(%s::uuid[]) AND deleted_at IS NULL ORDER BY id FOR KEY SHARE",
            [[str(project_id) for project_id in project_ids]],
        )


class EntryApproval(models.TextChoices):
    # Nobody was asked yet
    OPEN = "open"
    WAITING = "waiting"
    APPROVED = "approved"
    SENT_BACK = "sent_back"


class EntrySource(models.TextChoices):
    TYPED = "typed"
    TIMER = "timer"


class TimeEntry(ProjectBaseModel):
    """Time someone spent on a project, and usually on a work item.

    The hours outlive the work item, because a client may still have to pay for them.
    ``work_item`` keeps its key and name for that case. It's empty when there never was one.
    """

    RECORD_TYPE = "time_entry"
    RECORD_MODULE = "time"
    WEBHOOK_FIELDS = ("date", "minutes", "billable_minutes", "project", "work_item", "person")

    issue = models.ForeignKey("db.Issue", on_delete=models.SET_NULL, related_name="time_entries", null=True, blank=True)
    work_item = models.CharField(max_length=300, blank=True)
    user = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="time_entries")
    date = models.DateField()
    minutes = models.PositiveIntegerField()
    note = models.CharField(max_length=500, blank=True)
    # Only counts while the work is for a client
    is_billable = models.BooleanField(default=True)
    # What the client is billed. The same as ``minutes`` until someone changes it, and zero when it isn't billable
    billable_minutes = models.PositiveIntegerField()
    # The line of a budget it counts against. Empty: it isn't on a budget
    service = models.ForeignKey(
        "db.Service", on_delete=models.SET_NULL, related_name="time_entries", null=True, blank=True
    )
    # The client whoever wrote the note knew would read it. Empty: it was written for the team
    note_shared_with = models.ForeignKey(
        "db.ClientCompany", on_delete=models.SET_NULL, related_name="shared_time_notes", null=True, blank=True
    )
    # Only counts while the workspace approves hours, see plane.utils.time_approval
    approval = models.CharField(max_length=20, choices=EntryApproval.choices, default=EntryApproval.OPEN)
    approved_at = models.DateTimeField(null=True, blank=True)
    # Empty for time from before the workspace started approving hours
    approved_by = models.ForeignKey(
        settings.AUTH_USER_MODEL, on_delete=models.SET_NULL, related_name="approved_time_entries", null=True, blank=True
    )
    # What has to change, and how the entry was when it was sent back
    sent_back_note = models.CharField(max_length=500, blank=True)
    sent_back_was = models.JSONField(null=True, blank=True)
    source = models.CharField(max_length=20, choices=EntrySource.choices, default=EntrySource.TYPED)

    class Meta:
        indexes = [
            models.Index(fields=["workspace", "date"], name="time_entry_workspace_date_idx"),
            models.Index(fields=["workspace", "user", "date"], name="time_entry_week_idx"),
        ]
        verbose_name = "Time Entry"
        verbose_name_plural = "Time Entries"
        db_table = "time_entries"
        ordering = ("-date", "-created_at")

    def save(self, *args, **kwargs):
        if self.billable_minutes is None:
            self.billable_minutes = self.minutes if self.is_billable else 0
        if not self._state.adding:
            return super().save(*args, **kwargs)
        with transaction.atomic():
            hold_project(self.project_id)
            super().save(*args, **kwargs)

    @classmethod
    def readable_by(cls, user, slug):
        """Their own, those of people they manage, and everyone's where they're an admin."""
        from plane.utils.approvals import Approvers
        from plane.utils.time_tracking import admin_project_ids, is_workspace_admin, team_project_ids

        entries = cls.objects.filter(workspace__slug=slug).select_related("workspace")
        if is_workspace_admin(user, slug):
            return entries
        team = Approvers(slug)
        managed = [person_id for person_id in team.members if team.manages(user, person_id)]
        return entries.filter(
            Q(user=user, project_id__in=team_project_ids(user, slug))
            | Q(project_id__in=admin_project_ids(user, slug))
            | Q(user_id__in=managed)
        )

    def hides_from(self, user, slug):
        """See ``plane.utils.activity``. Time can come from a project this person isn't in."""
        from plane.utils.time_tracking import is_workspace_admin, team_project_ids

        if is_workspace_admin(user, slug):
            return None
        open_ids = {str(self.project_id), *map(str, team_project_ids(user, slug))}
        project_keys = {"project": "id", "work_item": "project_id", "line": "project_id"}

        def hides(field, value):
            return bool(value) and field in project_keys and value.get(project_keys[field]) not in open_ids

        return hides

    def webhook_data(self):
        """No note and no amounts."""
        return {
            "id": str(self.id),
            "project_id": str(self.project_id),
            "work_item_id": str(self.issue_id) if self.issue_id else None,
            "user_id": str(self.user_id),
            "date": self.date.isoformat(),
            "minutes": self.minutes,
            "billable_minutes": self.billable_minutes,
            "approval": str(self.approval),
        }


class Timer(BaseModel):
    """A person's timer. Saving it makes a ``TimeEntry``.

    One per workspace runs or is paused. One that was stopped without a project waits until its owner says what
    it was for, and there can be any number of those.
    """

    workspace = models.ForeignKey("db.Workspace", on_delete=models.CASCADE, related_name="workspace_timer")
    # Both can be filled in later
    project = models.ForeignKey(Project, on_delete=models.CASCADE, related_name="project_timer", null=True, blank=True)
    issue = models.ForeignKey("db.Issue", on_delete=models.CASCADE, related_name="timers", null=True, blank=True)
    user = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="timers")
    # Time from before the last pause
    seconds = models.PositiveIntegerField(default=0)
    # Empty while paused
    running_since = models.DateTimeField(null=True, blank=True)
    note = models.CharField(max_length=500, blank=True)
    # Set when it's done, but nobody said yet what it was for
    stopped_at = models.DateTimeField(null=True, blank=True)
    # The day the time of a stopped timer belongs to
    day = models.DateField(null=True, blank=True)
    # When its owner heard that it still runs
    reminded_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        constraints = [
            models.UniqueConstraint(
                fields=["workspace", "user"],
                condition=Q(deleted_at__isnull=True, stopped_at__isnull=True),
                name="timer_unique_user_workspace_when_deleted_at_null",
            )
        ]
        verbose_name = "Timer"
        verbose_name_plural = "Timers"
        db_table = "timers"
        ordering = ("-created_at",)

    def save(self, *args, **kwargs):
        if self.project_id:
            self.workspace_id = self.project.workspace_id
        super().save(*args, **kwargs)

    @property
    def total_seconds(self):
        running = timezone.now() - self.running_since if self.running_since else timedelta()
        return self.seconds + max(0, int(running.total_seconds()))
