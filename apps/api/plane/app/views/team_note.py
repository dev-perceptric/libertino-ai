# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Notes about deals and clients, their files, and the timeline they're in."""

# Python imports
from uuid import uuid4

# Django imports
from django.conf import settings
from django.http import HttpResponseRedirect
from django.utils.functional import cached_property

# Third party imports
from rest_framework import serializers, status
from rest_framework.exceptions import NotFound, PermissionDenied
from rest_framework.response import Response

# Module imports
from plane.app.permissions import ROLE, allow_permission
from plane.app.views.base import BaseAPIView
from plane.app.views.deal.base import ChecksInput
from plane.app.views.portal.client import DOWNLOAD_LINK_SECONDS
from plane.db.models import FileAsset, TeamNote, Workspace
from plane.db.models.team_note import TEAM_NOTE_FILE
from plane.settings.storage import S3Storage
from plane.utils.api import asked_page
from plane.utils.clients import clients_for
from plane.utils.deal_rules import DealError
from plane.utils.modules import NeedsModule, module_is_off, module_on
from plane.utils.money import Money
from plane.utils.path_validator import sanitize_filename
from plane.utils.team_notes import NoteRows, delete_note, notes_for, save_note
from plane.utils.timeline import timeline

TEAM = [ROLE.ADMIN, ROLE.MEMBER]


class NoteSerializer(serializers.Serializer):
    html = serializers.CharField(required=False, allow_blank=True, allow_null=True)
    file_ids = serializers.ListField(child=serializers.UUIDField(), required=False)
    # Who of the people it mentions gets added to the deal. Empty: nobody, and they don't hear about it
    add_ids = serializers.ListField(child=serializers.UUIDField(), required=False)


class UploadSerializer(serializers.Serializer):
    name = serializers.CharField(max_length=255)
    type = serializers.CharField()
    size = serializers.IntegerField(
        min_value=1, error_messages=dict.fromkeys(("required", "null", "invalid", "min_value"), "This file is empty.")
    )


class NotesBaseView(ChecksInput, BaseAPIView):
    @cached_property
    def money(self):
        return Money(self.request.user, self.kwargs["slug"])

    @cached_property
    def workspace(self):
        return Workspace.objects.get(slug=self.kwargs["slug"])

    def row(self, note, status_code=status.HTTP_200_OK):
        """The note as it is in the timeline."""
        return Response(NoteRows(self.money).by_id(TeamNote.objects.filter(pk=note.pk))[note.pk], status=status_code)

    def write(self, **about):
        note = TeamNote(workspace=self.workspace, author=self.request.user, **about)
        save_note(note, money=self.money, data=self.checked(NoteSerializer))
        return self.row(note, status.HTTP_201_CREATED)

    def page(self, **about):
        page, only_notes = asked_page(self.request), self.request.query_params.get("kind") == "note"
        rows, total = timeline(
            self.money, only_notes=only_notes, limit=page.stop - page.start, offset=page.start, **about
        )
        return Response({"results": rows, "total": total})


class DealNotesEndpoint(NeedsModule, NotesBaseView):
    module = "sales"

    @allow_permission(TEAM, level="WORKSPACE")
    def post(self, request, slug, deal_id):
        deal = self.money.deals().select_related("client").get(pk=deal_id)
        return self.write(deal=deal, client=deal.client)


class DealTimelineEndpoint(NeedsModule, NotesBaseView):
    module = "sales"

    @allow_permission(TEAM, level="WORKSPACE")
    def get(self, request, slug, deal_id):
        deals = self.money.deals().filter(pk=deal_id)
        deals.get()
        return self.page(deals=deals)


class ClientNotesBaseView(NeedsModule, NotesBaseView):
    module = "clients"

    def client(self):
        client = clients_for(self.request.user, self.money.slug).get(pk=self.kwargs["company_id"])
        if not self.money.sees_some:
            raise PermissionDenied("Ask an admin if you need to see the notes about this client.")
        return client


class ClientNotesEndpoint(ClientNotesBaseView):
    @allow_permission(TEAM, level="WORKSPACE")
    def post(self, request, slug, company_id):
        return self.write(client=self.client())


class ClientTimelineEndpoint(ClientNotesBaseView):
    @allow_permission(TEAM, level="WORKSPACE")
    def get(self, request, slug, company_id):
        client = self.client()
        return self.page(client=client, deals=self.money.deals().filter(client=client))


class TeamNoteEndpoint(NotesBaseView):
    def note(self):
        return notes_for(self.money).select_related("workspace", "client", "deal").get(pk=self.kwargs["note_id"])

    @allow_permission(TEAM, level="WORKSPACE")
    def patch(self, request, slug, note_id):
        note = self.note()
        if note.author_id != request.user.id:
            raise PermissionDenied("Only whoever wrote this note can change it.")
        save_note(note, money=self.money, data=self.checked(NoteSerializer))
        return self.row(note)

    @allow_permission(TEAM, level="WORKSPACE")
    def delete(self, request, slug, note_id):
        note = self.note()
        if note.author_id != request.user.id and not self.money.is_admin:
            raise PermissionDenied("Only whoever wrote this note and admins can delete it.")
        delete_note(note)
        return Response(status=status.HTTP_204_NO_CONTENT)


class TeamNoteFilesEndpoint(NotesBaseView):
    @allow_permission(TEAM, level="WORKSPACE")
    def post(self, request, slug):
        """Start an upload. The file is for whoever uploads it, until it's under a note."""
        if not (module_on(slug, "sales") or module_on(slug, "clients")):
            raise module_is_off()
        if not self.money.sees_some:
            raise PermissionDenied("Ask an admin if you need to write notes.")
        file = self.checked(UploadSerializer)
        if file["type"] not in settings.ATTACHMENT_MIME_TYPES:
            raise DealError("This type of file can't be uploaded.", field="type")
        if file["size"] > settings.FILE_SIZE_LIMIT:
            limit = settings.FILE_SIZE_LIMIT // (1024 * 1024)
            raise DealError(f"Files can be up to {limit} MB. For bigger ones, paste a link instead.", field="size")
        name = sanitize_filename(file["name"]) or "unnamed"
        asset = FileAsset(
            attributes={**file, "name": name},
            asset=f"{self.workspace.id}/{uuid4().hex}-{name}",
            size=file["size"],
            workspace=self.workspace,
            entity_type=TEAM_NOTE_FILE,
        )
        asset.save(created_by_id=request.user.id)
        upload_data = S3Storage(request=request).generate_presigned_post(
            object_name=asset.asset.name, file_type=file["type"], file_size=file["size"]
        )
        return Response({"upload_data": upload_data, "asset_id": str(asset.id)}, status=status.HTTP_201_CREATED)


class TeamNoteFileEndpoint(NotesBaseView):
    def files(self):
        return FileAsset.objects.filter(
            pk=self.kwargs["file_id"], workspace__slug=self.kwargs["slug"], entity_type=TEAM_NOTE_FILE, is_deleted=False
        )

    @allow_permission(TEAM, level="WORKSPACE")
    def patch(self, request, slug, file_id):
        """Finish an upload."""
        file = self.files().get(created_by=request.user)
        file.is_uploaded = True
        file.save(update_fields=["is_uploaded"])
        return Response({"id": str(file.id), "name": file.attributes["name"], "size": int(file.size)})

    @allow_permission(TEAM, level="WORKSPACE")
    def get(self, request, slug, file_id):
        """Check access to the note, then redirect to a link that stops working after a few minutes."""
        file = self.files().get(is_uploaded=True)
        if file.entity_identifier:
            can_open = notes_for(self.money).filter(pk=file.entity_identifier).exists()
        else:
            can_open = file.created_by_id == request.user.id
        if not can_open:
            raise NotFound("There's nothing here that you can open.")
        url = S3Storage(request=request).generate_presigned_url(
            object_name=file.asset.name,
            expiration=DOWNLOAD_LINK_SECONDS,
            disposition="inline" if request.query_params.get("inline") else "attachment",
            filename=file.attributes.get("name"),
            content_type=file.attributes.get("type"),
        )
        return HttpResponseRedirect(url)
