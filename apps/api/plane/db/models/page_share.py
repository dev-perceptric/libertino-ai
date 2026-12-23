# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

# Django imports
from django.conf import settings
from django.db import models
from django.db.models import Q
from django.utils import timezone

# Module imports
from .project import ProjectBaseModel


class PageShare(ProjectBaseModel):
    """A page one client can read in their portal. It holds no copy: they read the page as it is now."""

    RECORD_TYPE = "page_share"

    page = models.ForeignKey("db.Page", on_delete=models.CASCADE, related_name="shares")
    company = models.ForeignKey("db.ClientCompany", on_delete=models.CASCADE, related_name="page_shares")
    shared_by = models.ForeignKey(
        settings.AUTH_USER_MODEL, on_delete=models.SET_NULL, related_name="page_shares", null=True
    )
    # The last time sharing started
    shared_at = models.DateTimeField(default=timezone.now)
    can_comment = models.BooleanField(default=True)
    # Set when sharing stopped. The row stays, so the comments come back when it's shared again.
    ended_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        constraints = [
            models.UniqueConstraint(
                fields=["page", "company"],
                condition=Q(deleted_at__isnull=True),
                name="page_share_unique_when_deleted_at_null",
            )
        ]
        verbose_name = "Page Share"
        verbose_name_plural = "Page Shares"
        db_table = "page_shares"
        ordering = ("created_at",)

    @classmethod
    def readable_by(cls, user, slug):
        from plane.utils.time_tracking import team_project_ids

        # A page can be made private after sharing stopped
        return cls.objects.filter(
            Q(page__access=0) | Q(page__owned_by=user),
            workspace__slug=slug,
            project_id__in=team_project_ids(user, slug),
        )

    def webhook_data(self):
        return {
            "id": str(self.id),
            "project_id": str(self.project_id),
            "page_id": str(self.page_id),
            "name": self.page.name,
            "client_id": str(self.company_id),
            "can_comment": self.can_comment,
            "state": "stopped" if self.ended_at else "shared",
        }


class PageShareComment(ProjectBaseModel):
    """What one client and the team write to each other about a shared page."""

    share = models.ForeignKey(PageShare, on_delete=models.CASCADE, related_name="comments")
    author = models.ForeignKey(
        settings.AUTH_USER_MODEL, on_delete=models.SET_NULL, related_name="page_share_comments", null=True
    )
    text = models.TextField()
    is_client = models.BooleanField(default=False)

    class Meta:
        verbose_name = "Page Share Comment"
        verbose_name_plural = "Page Share Comments"
        db_table = "page_share_comments"
        ordering = ("created_at",)
