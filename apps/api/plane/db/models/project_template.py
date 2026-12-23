# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

# Django imports
from django.db import models
from django.db.models import Q

# Module imports
from .base import BaseModel


class ProjectTemplate(BaseModel):
    """A project people can start from: dates are days from the start, people are roles."""

    RECORD_TYPE = "project_template"

    class Kind(models.TextChoices):
        CLIENT = "client"
        INTERNAL = "internal"

    workspace = models.ForeignKey("db.Workspace", on_delete=models.CASCADE, related_name="project_templates")
    # Empty: a starter nobody renamed, which reads in each person's language
    name = models.CharField(max_length=255, blank=True)
    # None: the starter's own words. Empty: someone emptied it
    description = models.TextField(blank=True, null=True)
    kind = models.CharField(max_length=20, choices=Kind.choices, default=Kind.CLIENT)
    # What collect_content makes. Empty: a starter nobody replaced
    content = models.JSONField(default=dict)
    # Roles, counts and length of the content, so a list doesn't have to load it
    summary = models.JSONField(default=dict)
    # Whether a date on a weekend moves to Monday
    moves_weekends = models.BooleanField(default=True)
    # Which of the ready-made templates this is
    starter = models.CharField(max_length=20, blank=True)
    archived_at = models.DateTimeField(null=True)

    class Meta:
        constraints = [
            models.UniqueConstraint(
                fields=["workspace", "starter"], condition=~Q(starter=""), name="project_template_unique_starter"
            )
        ]
        verbose_name = "Project Template"
        verbose_name_plural = "Project Templates"
        db_table = "project_templates"
        ordering = ("name", "created_at")

    @classmethod
    def readable_by(cls, user, slug):
        """Everyone on the team may use them. Guests get none."""
        return cls.objects.filter(
            workspace__slug=slug,
            workspace__workspace_member__member=user,
            workspace__workspace_member__role__gte=15,
            workspace__workspace_member__is_active=True,
            workspace__workspace_member__deleted_at__isnull=True,
        )
