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


class TimeEntry(ProjectBaseModel):
    """Time someone spent on a work item.

    The hours outlive the work item, because a client may still have to pay for them.
    ``work_item`` keeps its key and name for that case.
    """

    issue = models.ForeignKey("db.Issue", on_delete=models.SET_NULL, related_name="time_entries", null=True, blank=True)
    work_item = models.CharField(max_length=300)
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

    class Meta:
        indexes = [
            models.Index(fields=["workspace", "date"], name="time_entry_workspace_date_idx"),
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


class Timer(ProjectBaseModel):
    """The one running or paused timer of a person in a workspace. Saving it makes a ``TimeEntry``."""

    issue = models.ForeignKey("db.Issue", on_delete=models.CASCADE, related_name="timers")
    user = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="timers")
    # Time from before the last pause
    seconds = models.PositiveIntegerField(default=0)
    # Empty while paused
    running_since = models.DateTimeField(null=True, blank=True)

    class Meta:
        constraints = [
            models.UniqueConstraint(
                fields=["workspace", "user"],
                condition=Q(deleted_at__isnull=True),
                name="timer_unique_user_workspace_when_deleted_at_null",
            )
        ]
        verbose_name = "Timer"
        verbose_name_plural = "Timers"
        db_table = "timers"
        ordering = ("-created_at",)

    @property
    def total_seconds(self):
        running = timezone.now() - self.running_since if self.running_since else timedelta()
        return self.seconds + max(0, int(running.total_seconds()))
