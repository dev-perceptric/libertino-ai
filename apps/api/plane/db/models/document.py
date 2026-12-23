# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

# Django imports
from django.conf import settings
from django.db import models
from django.db.models import Q
from django.utils import timezone

from .base import BaseModel

# Module imports
from ..mixins import SoftDeletionQuerySet

# The kind of file a sent document has. It isn't in ``FileAsset.EntityTypeContext`` on purpose: the upload
# endpoints accept every value of that list, so anyone could make such a file.
SENT_DOCUMENT_ENTITY = "PRIVATE_SENT_DOCUMENT"


class DocumentFont(models.TextChoices):
    INTER = "inter"
    SOURCE_SERIF = "source_serif"


class DocumentPageSize(models.TextChoices):
    A4 = "A4"
    LETTER = "LETTER"


class DocumentStyle(BaseModel):
    """How the documents of a workspace look. The logo is the workspace logo."""

    workspace = models.ForeignKey("db.Workspace", on_delete=models.CASCADE, related_name="document_styles")
    # Empty: the color of the client portal, also when that changes later
    accent_color = models.CharField(max_length=7, blank=True)
    font = models.CharField(max_length=20, choices=DocumentFont.choices, default=DocumentFont.INTER)
    page_size = models.CharField(max_length=10, choices=DocumentPageSize.choices, default=DocumentPageSize.A4)
    footer = models.CharField(max_length=300, blank=True)

    class Meta:
        constraints = [
            models.UniqueConstraint(
                fields=["workspace"],
                condition=Q(deleted_at__isnull=True),
                name="document_style_unique_workspace_when_deleted_at_null",
            )
        ]
        verbose_name = "Document Style"
        verbose_name_plural = "Document Styles"
        db_table = "document_styles"
        ordering = ("-created_at",)


class SentDocumentQuerySet(SoftDeletionQuerySet):
    def update(self, **kwargs):
        if set(kwargs) - {"deleted_at"}:
            raise ValueError("A sent document can't change. Store a new version.")
        return super().update(**kwargs)

    def delete(self, soft=True):
        raise ValueError("A sent document can't be deleted.")


class SentDocumentManager(models.Manager.from_queryset(SentDocumentQuerySet)):
    def get_queryset(self):
        return super().get_queryset().filter(deleted_at__isnull=True)


class SentDocument(BaseModel):
    """A document exactly as it was sent: its data, its look and its file. A correction is a new version."""

    # What the cleanup after deleting a workspace writes
    MAY_CHANGE = {"deleted_at", "updated_at", "updated_by_id"}

    workspace = models.ForeignKey("db.Workspace", on_delete=models.CASCADE, related_name="sent_documents")
    # What it's about, such as an invoice
    record_type = models.CharField(max_length=40)
    record_id = models.UUIDField()
    version = models.PositiveIntegerField()
    template = models.CharField(max_length=40)
    language = models.CharField(max_length=10)
    data = models.JSONField()
    # ``document_style()`` on that day, with the logo itself as a small picture in ``logo``
    style = models.JSONField()
    file = models.ForeignKey("db.FileAsset", on_delete=models.RESTRICT, related_name="+")
    filename = models.CharField(max_length=255)
    # Fingerprint of the file
    sha256 = models.CharField(max_length=64)
    sent_by = models.ForeignKey(
        settings.AUTH_USER_MODEL, on_delete=models.SET_NULL, related_name="sent_documents", null=True
    )
    sent_at = models.DateTimeField(default=timezone.now)

    objects = SentDocumentManager()

    class Meta:
        constraints = [
            models.UniqueConstraint(
                fields=["record_type", "record_id", "version"], name="sent_document_unique_record_version"
            )
        ]
        verbose_name = "Sent Document"
        verbose_name_plural = "Sent Documents"
        db_table = "sent_documents"
        ordering = ("-sent_at",)

    def save(self, *args, **kwargs):
        if not self._state.adding:
            stored = type(self).all_objects.filter(pk=self.pk).values().get()
            if any(getattr(self, name) != value for name, value in stored.items() if name not in self.MAY_CHANGE):
                raise ValueError("A sent document can't change. Store a new version.")
            # Without a signed-in person, BaseModel would empty created_by
            kwargs["disable_auto_set_user"] = True
        super().save(*args, **kwargs)

    def delete(self, *args, **kwargs):
        raise ValueError("A sent document can't be deleted.")
