# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

from django.urls import path

from plane.app.views.contact import (
    ContactEndpoint,
    ContactExportEndpoint,
    ContactInviteEndpoint,
    ContactRemoveEndpoint,
    ContactsEndpoint,
)

CONTACTS = "workspaces/<str:slug>/contacts/"

urlpatterns = [
    path(CONTACTS, ContactsEndpoint.as_view(), name="contacts"),
    path(f"{CONTACTS}<uuid:contact_id>/", ContactEndpoint.as_view(), name="contact"),
    path(f"{CONTACTS}<uuid:contact_id>/invite/", ContactInviteEndpoint.as_view(), name="contact-invite"),
    path(f"{CONTACTS}<uuid:contact_id>/export/", ContactExportEndpoint.as_view(), name="contact-export"),
    path(f"{CONTACTS}<uuid:contact_id>/remove/", ContactRemoveEndpoint.as_view(), name="contact-remove"),
]
