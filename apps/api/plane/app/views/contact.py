# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""The people the agency knows, at clients, at leads and at no company yet. Knowing them opens nothing for them."""

# Python imports
from functools import cached_property

# Django imports
from django.db.models import Case, F, Q, Value, When
from django.db.models.functions import Coalesce, Concat, NullIf, Trim
from django.http import JsonResponse

# Third party imports
from rest_framework import serializers, status
from rest_framework.exceptions import PermissionDenied
from rest_framework.response import Response

# Module imports
from plane.app.permissions import ROLE, allow_permission
from plane.app.views.base import BaseAPIView
from plane.app.views.deal.base import ChecksInput
from plane.db.models import ClientStage, Workspace
from plane.utils.api import asked_page
from plane.utils.client_portal import person_name
from plane.utils.clients import (
    CONTACT_SWITCHES,
    add_contact,
    cant_invite,
    change_contact,
    contacts_for,
    delete_contact,
    send_invitation,
)
from plane.utils.modules import NeedsModule
from plane.utils.money import Money
from plane.utils.person_data import export_person, person_of, remove_person, what_goes

TEAM = [ROLE.ADMIN, ROLE.MEMBER]
# People who joined go by the name of their account, the same as ``person_name``
SHOWN_NAME = Case(
    When(user__isnull=True, then=F("name")),
    default=Coalesce(
        NullIf(Trim(Concat("user__first_name", Value(" "), "user__last_name")), Value("")), F("user__display_name")
    ),
)


class ContactSerializer(serializers.Serializer):
    name = serializers.CharField(
        max_length=255,
        error_messages={
            **{code: "What's their name?" for code in ("required", "null", "blank", "invalid")},
            "max_length": "Keep the name under 255 characters.",
        },
    )
    email = serializers.CharField(
        error_messages={code: "Enter a valid email address." for code in ("required", "null", "blank", "invalid")}
    )
    # Empty: someone who isn't at a client
    company_id = serializers.UUIDField(
        required=False, allow_null=True, error_messages={"invalid": "Pick a client you work for."}
    )
    job_title = serializers.CharField(max_length=120, required=False, allow_blank=True)
    phone = serializers.CharField(max_length=40, required=False, allow_blank=True)
    note = serializers.CharField(max_length=2000, required=False, allow_blank=True)


class ChangeContactSerializer(ContactSerializer):
    can_approve = serializers.BooleanField(required=False)
    handles_invoices = serializers.BooleanField(required=False)


class ContactQuerySerializer(serializers.Serializer):
    search = serializers.CharField(required=False, allow_blank=True)
    # Stages with commas in between. "none" is for people without a company
    stage = serializers.CharField(required=False, allow_blank=True)
    company = serializers.UUIDField(required=False)


class ContactsBaseView(ChecksInput, NeedsModule, BaseAPIView):
    module = "clients"

    def initial(self, request, *args, **kwargs):
        super().initial(request, *args, **kwargs)
        self.money = Money(request.user, kwargs["slug"])

    @cached_property
    def workspace(self):
        return Workspace.objects.get(slug=self.kwargs["slug"])

    def contacts(self):
        return contacts_for(self.request.user, self.money.slug).select_related("company", "user")

    def contact_to_change(self, contact_id):
        contact = self.contacts().get(pk=contact_id)
        self.check_money()
        return contact

    def check_money(self):
        """Someone who sees no amounts sees no notes either, so they can't write over one they don't know about."""
        if not self.money.sees_some:
            raise PermissionDenied("Ask an admin if you need to add people.")

    def row(self, contact) -> dict:
        company = contact.company
        return {
            "id": str(contact.id),
            "name": person_name(contact.user) if contact.user else contact.name,
            "email": contact.email,
            "job_title": contact.job_title,
            "phone": contact.phone,
            **({"note": contact.note} if self.money.sees_some else {}),
            "company": company and {"id": str(company.id), "name": company.name, "stage": company.stage},
            "portal": "joined" if contact.user_id else "invited" if contact.invited_at else "none",
            **{switch: getattr(contact, switch) for switch in CONTACT_SWITCHES},
            "can_edit": self.money.sees_some,
            "can_invite": bool(
                self.money.is_admin and company and contact.user_id is None and cant_invite(company) is None
            ),
        }

    def answer(self, contact_id, status_code=status.HTTP_200_OK):
        return Response(self.row(self.contacts().get(pk=contact_id)), status=status_code)


class ContactsEndpoint(ContactsBaseView):
    @allow_permission(TEAM, level="WORKSPACE")
    def get(self, request, slug):
        page, query = asked_page(request), self.checked(ContactQuerySerializer, data=request.query_params)
        contacts = self.contacts().annotate(shown_name=SHOWN_NAME)
        for word in query.get("search", "").split():
            contacts = contacts.filter(
                Q(shown_name__icontains=word) | Q(email__icontains=word) | Q(company__name__icontains=word)
            )
        if stages := set(filter(None, query.get("stage", "").split(","))):
            at_none = Q(company__isnull=True) if "none" in stages else Q()
            contacts = contacts.filter(Q(company__stage__in=stages & set(ClientStage.values)) | at_none)
        if "company" in query:
            contacts = contacts.filter(company_id=query["company"])
        rows = contacts.order_by("shown_name", "email", "id")[page]
        return Response(
            {"results": [self.row(row) for row in rows], "total": contacts.count(), "can_add": self.money.sees_some}
        )

    @allow_permission(TEAM, level="WORKSPACE")
    def post(self, request, slug):
        """Only saves them. Nothing is sent, and the portal stays closed."""
        self.check_money()
        contact = add_contact(by=request.user, workspace=self.workspace, data=self.checked(ContactSerializer))
        return self.answer(contact.id, status.HTTP_201_CREATED)


class ContactEndpoint(ContactsBaseView):
    @allow_permission(TEAM, level="WORKSPACE")
    def get(self, request, slug, contact_id):
        return self.answer(contact_id)

    @allow_permission(TEAM, level="WORKSPACE")
    def patch(self, request, slug, contact_id):
        contact = self.contact_to_change(contact_id)
        data = self.checked(ChangeContactSerializer, partial=True)
        if not self.money.is_admin and set(CONTACT_SWITCHES) & set(data):
            raise PermissionDenied("Ask an admin to change what this person can do in the portal.")
        change_contact(contact, by=request.user, data=data)
        # Someone can move a person to where they don't see them themselves
        return self.answer(contact_id)

    @allow_permission([ROLE.ADMIN], level="WORKSPACE")
    def delete(self, request, slug, contact_id):
        delete_contact(self.contacts().get(pk=contact_id), by=request.user)
        return Response(status=status.HTTP_204_NO_CONTENT)


class ContactInviteEndpoint(ContactsBaseView):
    @allow_permission([ROLE.ADMIN], level="WORKSPACE")
    def post(self, request, slug, contact_id):
        """Let them into the portal, or send the invitation again with a new link."""
        send_invitation(self.contacts().get(pk=contact_id), by=request.user)
        return self.answer(contact_id)


class ContactExportEndpoint(ContactsBaseView):
    @allow_permission([ROLE.ADMIN], level="WORKSPACE")
    def get(self, request, slug, contact_id):
        """A file with everything this workspace knows about them."""
        person = person_of(self.contacts().get(pk=contact_id))
        response = JsonResponse(export_person(person), json_dumps_params={"indent": 2, "ensure_ascii": False})
        # The address stays out of the name, which ends up in the history of a browser
        response["Content-Disposition"] = 'attachment; filename="person.json"'
        response["Cache-Control"] = "no-store"
        return response


class RemovePersonSerializer(serializers.Serializer):
    email = serializers.CharField(allow_blank=True, default="")


class ContactRemoveEndpoint(ContactsBaseView):
    @allow_permission([ROLE.ADMIN], level="WORKSPACE")
    def get(self, request, slug, contact_id):
        return Response(what_goes(person_of(self.contacts().get(pk=contact_id))))

    @allow_permission([ROLE.ADMIN], level="WORKSPACE")
    def post(self, request, slug, contact_id):
        """Forget this person. It can't be taken back."""
        person = person_of(self.contacts().get(pk=contact_id))
        remove_person(person, by=request.user, **self.checked(RemovePersonSerializer))
        return Response(status=status.HTTP_204_NO_CONTENT)
