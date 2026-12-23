# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

# Django imports
from django.conf import settings
from django.db import models

# Module imports
from .project import ProjectBaseModel


class ProjectHealth(models.TextChoices):
    ON_TRACK = "on_track"
    AT_RISK = "at_risk"
    OFF_TRACK = "off_track"


class ProjectUpdate(ProjectBaseModel):
    """How a project is going, in a few words. The newest one is the project's health."""

    author = models.ForeignKey(
        settings.AUTH_USER_MODEL, on_delete=models.SET_NULL, related_name="project_updates", null=True
    )
    health = models.CharField(max_length=20, choices=ProjectHealth.choices)
    text = models.TextField()
    # The client who can read it in their portal. Empty: only the team can.
    company = models.ForeignKey(
        "db.ClientCompany", on_delete=models.SET_NULL, related_name="project_updates", null=True, blank=True
    )

    class Meta:
        verbose_name = "Project Update"
        verbose_name_plural = "Project Updates"
        db_table = "project_updates"
        ordering = ("-created_at",)

    RECORD_TYPE = "project_update"
    # The text can be for the team only, and an edit has the old one too
    WEBHOOK_FIELDS = ("health", "client")

    @classmethod
    def readable_by(cls, user, slug):
        """The updates in the projects this person works in."""
        from plane.utils.time_tracking import team_project_ids

        return cls.objects.filter(project_id__in=team_project_ids(user, slug))

    def webhook_data(self):
        return {"project_id": self.project_id, "health": self.health}
