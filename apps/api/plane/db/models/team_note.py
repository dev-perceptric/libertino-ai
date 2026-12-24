# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

# Django imports
from django.conf import settings
from django.db import models

# Module imports
from .base import BaseModel

# Files of a note. The general file addresses refuse everything that starts with PRIVATE_
TEAM_NOTE_FILE = "PRIVATE_TEAM_NOTE"


class TeamNote(BaseModel):
    """What the team writes down about a client or a deal. Clients never see it.

    Its files are ``FileAsset`` rows with ``TEAM_NOTE_FILE`` as their type and the note as their record.
    """

    workspace = models.ForeignKey("db.Workspace", on_delete=models.CASCADE, related_name="team_notes")
    client = models.ForeignKey("db.ClientCompany", on_delete=models.CASCADE, related_name="team_notes")
    # Empty: it's about the client. With a deal, only people who can open it read the note
    deal = models.ForeignKey("db.Deal", on_delete=models.CASCADE, related_name="team_notes", null=True, blank=True)
    html = models.TextField(blank=True)
    # The same without tags
    text = models.TextField(blank=True)
    # Empty: their account is gone
    author = models.ForeignKey(
        settings.AUTH_USER_MODEL, on_delete=models.SET_NULL, related_name="team_notes", null=True, blank=True
    )
    edited_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        verbose_name = "Team Note"
        verbose_name_plural = "Team Notes"
        db_table = "team_notes"
        ordering = ("-created_at",)
