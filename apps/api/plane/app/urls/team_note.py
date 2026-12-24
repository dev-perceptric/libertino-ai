# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

from django.urls import path

from plane.app.views.team_note import (
    ClientNotesEndpoint,
    ClientTimelineEndpoint,
    DealNotesEndpoint,
    DealTimelineEndpoint,
    TeamNoteEndpoint,
    TeamNoteFileEndpoint,
    TeamNoteFilesEndpoint,
)

WORKSPACE = "workspaces/<str:slug>/"

urlpatterns = [
    path(f"{WORKSPACE}deals/<uuid:deal_id>/notes/", DealNotesEndpoint.as_view(), name="deal-notes"),
    path(f"{WORKSPACE}deals/<uuid:deal_id>/timeline/", DealTimelineEndpoint.as_view(), name="deal-timeline"),
    path(f"{WORKSPACE}clients/<uuid:company_id>/notes/", ClientNotesEndpoint.as_view(), name="client-notes"),
    path(f"{WORKSPACE}clients/<uuid:company_id>/timeline/", ClientTimelineEndpoint.as_view(), name="client-timeline"),
    path(f"{WORKSPACE}team-notes/<uuid:note_id>/", TeamNoteEndpoint.as_view(), name="team-note"),
    path(f"{WORKSPACE}team-note-files/", TeamNoteFilesEndpoint.as_view(), name="team-note-files"),
    path(f"{WORKSPACE}team-note-files/<uuid:file_id>/", TeamNoteFileEndpoint.as_view(), name="team-note-file"),
]
