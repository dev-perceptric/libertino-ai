# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

# Django imports
from django.db import models
from django.db.models import Q

# Module imports
from .project import ProjectBaseModel


class MilestoneState(models.TextChoices):
    PLANNED = "planned"
    DONE = "done"


class Milestone(ProjectBaseModel):
    """A date with a name, such as "First design" or "Launch"."""

    RECORD_TYPE = "milestone"
    WEBHOOK_FIELDS = ("name", "date", "state")

    name = models.CharField(max_length=120)
    date = models.DateField()
    color = models.CharField(max_length=7, default="#1d4ed8")
    state = models.CharField(max_length=20, choices=MilestoneState.choices, default=MilestoneState.PLANNED)
    # The client who sees it in their portal. Empty: only the team does.
    company = models.ForeignKey(
        "db.ClientCompany", on_delete=models.SET_NULL, related_name="milestones", null=True, blank=True
    )
    # When someone last answered "not yet" to whether it's done
    not_done_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        verbose_name = "Milestone"
        verbose_name_plural = "Milestones"
        db_table = "milestones"
        ordering = ("date", "created_at")

    def __str__(self):
        return self.name

    @classmethod
    def readable_by(cls, user, slug):
        from plane.utils.time_tracking import team_project_ids

        return cls.objects.filter(workspace__slug=slug, project_id__in=team_project_ids(user, slug))

    def webhook_data(self):
        return {
            "id": str(self.id),
            "project_id": str(self.project_id),
            "name": self.name,
            "date": self.date.isoformat(),
            "state": str(self.state),
            "client_id": str(self.company_id) if self.company_id else None,
        }


class MilestoneWorkItem(ProjectBaseModel):
    """Work that has to be finished before a milestone is."""

    milestone = models.ForeignKey(Milestone, on_delete=models.CASCADE, related_name="links")
    issue = models.ForeignKey("db.Issue", on_delete=models.CASCADE, related_name="milestone_links")

    class Meta:
        constraints = [
            models.UniqueConstraint(
                fields=["milestone", "issue"],
                condition=Q(deleted_at__isnull=True),
                name="milestone_work_item_unique_when_deleted_at_null",
            )
        ]
        verbose_name = "Milestone Work Item"
        verbose_name_plural = "Milestone Work Items"
        db_table = "milestone_work_items"
        ordering = ("created_at",)
