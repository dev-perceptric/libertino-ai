# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Next steps: on a deal, and the ones that wait for whoever is signed in."""

# Django imports
from django.db import transaction

# Third party imports
from rest_framework import serializers, status
from rest_framework.exceptions import PermissionDenied
from rest_framework.response import Response

# Module imports
from plane.app.permissions import allow_permission
from plane.app.views.deal.base import TEAM, DealBaseView
from plane.app.views.deal.deal import texts
from plane.db.models import DealStep
from plane.utils.api import asked_page
from plane.utils.deal_steps import add_step, change_step, steps_of
from plane.utils.deals import locked_deal


class StepSerializer(serializers.Serializer):
    text = serializers.CharField(max_length=300, error_messages=texts("Say what has to happen."))
    # Empty: the owner of the deal
    person_id = serializers.UUIDField(
        required=False, allow_null=True, error_messages=texts("Pick someone from the team.")
    )
    due_on = serializers.DateField(required=False, allow_null=True, error_messages=texts("Pick a date."))


class ChangeStepSerializer(StepSerializer):
    is_done = serializers.BooleanField(required=False)


class DealStepsEndpoint(DealBaseView):
    @allow_permission(TEAM, level="WORKSPACE")
    def post(self, request, slug, deal_id):
        with transaction.atomic():
            deal = self.deal_to_change(deal_id)
            add_step(deal, by=request.user, **self.checked(StepSerializer))
        return self.detail(deal_id, status.HTTP_201_CREATED)


class DealStepEndpoint(DealBaseView):
    def held(self, step_id):
        """The step and its deal, held until the end of the transaction, and whether they may change all of it."""
        deal_id = DealStep.objects.values_list("deal_id", flat=True).get(pk=step_id, deal__in=self.money.deals())
        deal = locked_deal(self.money.slug, deal_id, self.request.user)
        step = DealStep.objects.select_related("person").get(pk=step_id)
        step.deal = deal
        return step, self.money.changes_deal(deal)

    @allow_permission(TEAM, level="WORKSPACE")
    def patch(self, request, slug, step_id):
        with transaction.atomic():
            step, can_change_all = self.held(step_id)
            data = self.checked(ChangeStepSerializer, partial=True)
            change_step(step, by=request.user, can_change_all=can_change_all, data=data)
        return self.detail(step.deal_id)

    @allow_permission(TEAM, level="WORKSPACE")
    def delete(self, request, slug, step_id):
        with transaction.atomic():
            step, can_change_all = self.held(step_id)
            if not can_change_all:
                raise PermissionDenied("Only the owner of this deal and admins can change this step.")
            step.delete()
        return self.detail(step.deal_id)


class MyDealStepsEndpoint(DealBaseView):
    @allow_permission(TEAM, level="WORKSPACE")
    def get(self, request, slug):
        page = asked_page(request)
        steps = steps_of(request.user, self.workspace)
        rows = [
            {
                "id": str(step.id),
                "text": step.text,
                "due_on": step.due_on,
                "is_late": step.due_on is not None and step.due_on < self.today,
                "kind": step.kind,
                "deal": {"id": str(step.deal_id), "name": step.deal.name},
                "client_name": step.deal.client.name,
            }
            for step in steps[page]
        ]
        return Response({"results": rows, "total": len(steps)})
