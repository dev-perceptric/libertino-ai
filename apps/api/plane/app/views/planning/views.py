# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""The settings of the plan, and the views people save for themselves."""

# Django imports
from django.db import transaction

# Third party imports
from rest_framework import serializers, status
from rest_framework.response import Response

# Module imports
from plane.app.permissions import allow_permission
from plane.app.views.planning.base import TEAM, PlanBaseView, checked, name_field, same_error
from plane.db.models import ClientCompany, Placeholder, PlanSettings, PlanView, User, WorkspaceMember
from plane.utils.api import body
from plane.utils.planning.board import settings_data
from plane.utils.planning.errors import BookingError

MAX_VIEWS = 30
BAD_VIEW = "We couldn't read this view. Reload the page, then save it again."


class PlanSettingsSerializer(serializers.Serializer):
    can_book_self = serializers.BooleanField(required=False, error_messages=same_error("Pick yes or no."))
    shows_maybe = serializers.BooleanField(required=False, error_messages=same_error("Pick yes or no."))


class PlanSettingsEndpoint(PlanBaseView):
    @allow_permission(TEAM, level="WORKSPACE")
    def get(self, request, slug):
        return Response(settings_data(self.access(request, slug).settings))

    @allow_permission(TEAM, level="WORKSPACE")
    def patch(self, request, slug):
        access = self.access(request, slug)
        if not access.is_admin:
            raise BookingError("Only admins can change these settings.", 403)
        values = checked(PlanSettingsSerializer(data=body(request)))
        with transaction.atomic():
            row, _ = PlanSettings.objects.get_or_create(workspace=access.workspace)
            for name, value in values.items():
                setattr(row, name, value)
            # Only what was sent, so two admins don't undo each other
            row.save(update_fields=[*values, "updated_by", "updated_at"])
            row.refresh_from_db()
        return Response(settings_data(row))


class IdsField(serializers.ListField):
    def __init__(self):
        child = serializers.UUIDField(error_messages=same_error(BAD_VIEW))
        super().__init__(child=child, default=list, max_length=500, error_messages=same_error(BAD_VIEW, "max_length"))


def choice_field(choices, default):
    return serializers.ChoiceField(
        choices=choices, default=default, error_messages=same_error(BAD_VIEW, "invalid_choice")
    )


class ViewSettingsSerializer(serializers.Serializer):
    by = choice_field(["person", "project"], "person")
    # Two weeks, six weeks, or six months
    span = choice_field([14, 42, 182], 42)
    sort = choice_field(["name", "free"], "name")
    person_ids = IdsField()
    project_ids = IdsField()
    client_ids = IdsField()


class PlanViewSerializer(serializers.Serializer):
    name = name_field()
    settings = ViewSettingsSerializer(error_messages=same_error(BAD_VIEW))


class PlanViewsBaseView(PlanBaseView):
    @staticmethod
    def own(access):
        return PlanView.objects.filter(workspace=access.workspace, user=access.user)

    def answer(self, access, **kwargs):
        rows = self.own(access).order_by("created_at")
        views = [{"id": str(row.id), "name": row.name, "settings": row.settings} for row in rows]
        return Response({"views": views}, **kwargs)

    @staticmethod
    def values(access, serializer) -> dict:
        """What was sent, without ids that this person can't see here."""
        values = checked(serializer)
        if "settings" not in values:
            return values
        settings, workspace = values["settings"], access.workspace
        members = WorkspaceMember.objects.filter(workspace=workspace, member__in=settings["person_ids"])
        there = {
            "person_ids": {
                *members.values_list("member_id", flat=True),
                *Placeholder.objects.filter(workspace=workspace).values_list("id", flat=True),
            },
            "project_ids": set(access.projects().values_list("id", flat=True)),
            "client_ids": set(ClientCompany.objects.filter(workspace=workspace).values_list("id", flat=True)),
        }
        kept = {name: [str(key) for key in settings[name] if key in known] for name, known in there.items()}
        return {**values, "settings": {**settings, **kept}}


class PlanViewsEndpoint(PlanViewsBaseView):
    @allow_permission(TEAM, level="WORKSPACE")
    def get(self, request, slug):
        return self.answer(self.access(request, slug))

    @allow_permission(TEAM, level="WORKSPACE")
    def post(self, request, slug):
        access = self.access(request, slug)
        values = self.values(access, PlanViewSerializer(data=body(request)))
        with transaction.atomic():
            # One at a time, so a second click can't pass the limit
            User.objects.select_for_update(no_key=True).get(id=request.user.id)
            if self.own(access).count() >= MAX_VIEWS:
                raise BookingError(f"You can save up to {MAX_VIEWS} views. Delete one first.")
            PlanView.objects.create(workspace=access.workspace, user=request.user, **values)
        return self.answer(access, status=status.HTTP_201_CREATED)


class PlanViewEndpoint(PlanViewsBaseView):
    def one(self, access, pk):
        row = self.own(access).filter(pk=pk).first()
        if row is None:
            raise BookingError("This view isn't there anymore.", 404)
        return row

    @allow_permission(TEAM, level="WORKSPACE")
    def patch(self, request, slug, pk):
        access = self.access(request, slug)
        row = self.one(access, pk)
        for name, value in self.values(access, PlanViewSerializer(data=body(request), partial=True)).items():
            setattr(row, name, value)
        row.save()
        return self.answer(access)

    @allow_permission(TEAM, level="WORKSPACE")
    def delete(self, request, slug, pk):
        access = self.access(request, slug)
        self.one(access, pk).delete()
        return self.answer(access)
