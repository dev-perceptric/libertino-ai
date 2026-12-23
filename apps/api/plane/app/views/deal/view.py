# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Filters for deals that people save. They're private until an admin shares them."""

# Django imports
from django.db.models import Q

# Third party imports
from rest_framework import serializers, status
from rest_framework.exceptions import PermissionDenied
from rest_framework.response import Response

# Module imports
from plane.app.permissions import allow_permission
from plane.app.views.deal.base import TEAM, DealBaseView
from plane.app.views.deal.deal import FilterSerializer, ListSerializer
from plane.db.models import DealLayout, DealView


class DealViewSerializer(serializers.Serializer):
    name = serializers.CharField(
        max_length=80, error_messages=dict.fromkeys(("required", "null", "blank"), "Give the view a name.")
    )
    filters = serializers.DictField(required=False)
    layout = serializers.ChoiceField(choices=DealLayout.choices, required=False)
    sort = serializers.ChoiceField(choices=ListSerializer().fields["sort"].choices, required=False, allow_blank=True)
    is_shared = serializers.BooleanField(required=False)

    def validate_filters(self, value):
        """Only what the list understands. It's kept as it was sent, because ids and dates have to stay text."""
        serializer = FilterSerializer(data=value)
        if set(value) - set(serializer.fields) or not serializer.is_valid():
            raise serializers.ValidationError("These filters don't work here. Set them again and save the view.")
        return value


class DealViewBaseView(DealBaseView):
    def views(self):
        """Their own, and the shared ones."""
        return DealView.objects.filter(Q(owner=self.request.user) | Q(is_shared=True), workspace__slug=self.money.slug)

    def can_edit(self, view):
        return view.owner_id == self.request.user.id or (view.is_shared and self.money.is_admin)

    def data(self, view):
        return {
            "id": str(view.id),
            "name": view.name,
            "layout": view.layout,
            "filters": view.filters,
            "sort": view.sort,
            "is_shared": view.is_shared,
            "can_edit": self.can_edit(view),
        }

    def view_to_change(self, view_id):
        view = self.views().get(pk=view_id)
        if not self.can_edit(view):
            raise PermissionDenied("Only admins can change a view that's shared.")
        return view

    def save(self, view, data):
        if data.get("is_shared", view.is_shared) != view.is_shared and not self.money.is_admin:
            raise PermissionDenied("Ask an admin to share this view.")
        for field, value in data.items():
            setattr(view, field, value)
        view.save()
        return view


class DealViewsEndpoint(DealViewBaseView):
    @allow_permission(TEAM, level="WORKSPACE")
    def get(self, request, slug):
        self.check_money()
        return Response({"results": [self.data(view) for view in self.views()]})

    @allow_permission(TEAM, level="WORKSPACE")
    def post(self, request, slug):
        self.check_money()
        view = self.save(DealView(workspace=self.workspace, owner=request.user), self.checked(DealViewSerializer))
        return Response(self.data(view), status=status.HTTP_201_CREATED)


class DealViewEndpoint(DealViewBaseView):
    @allow_permission(TEAM, level="WORKSPACE")
    def patch(self, request, slug, view_id):
        self.check_money()
        view = self.save(self.view_to_change(view_id), self.checked(DealViewSerializer, partial=True))
        return Response(self.data(view))

    @allow_permission(TEAM, level="WORKSPACE")
    def delete(self, request, slug, view_id):
        self.check_money()
        self.view_to_change(view_id).delete()
        return Response(status=status.HTTP_204_NO_CONTENT)
