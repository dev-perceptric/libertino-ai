# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""The stages of deals and the reasons why they're lost. Admins change them, on the Sales page of the settings."""

# Django imports
from django.db.models import Count, Exists, OuterRef

# Third party imports
from rest_framework import serializers
from rest_framework.response import Response

# Module imports
from plane.app.permissions import ROLE, allow_permission
from plane.app.views.deal.base import TEAM, DealBaseView
from plane.db.models import Deal, DealStage, LostReason
from plane.utils import deals

BAD_CHANCE = "Use a chance between 0 and 100."


class StageSerializer(serializers.Serializer):
    name = serializers.CharField(max_length=60, required=False, allow_blank=True)
    color = serializers.RegexField(r"^#[0-9a-fA-F]{6}$", required=False, error_messages={"invalid": "Pick a color."})
    chance = serializers.IntegerField(
        min_value=0,
        max_value=100,
        required=False,
        error_messages={"min_value": BAD_CHANCE, "max_value": BAD_CHANCE, "invalid": BAD_CHANCE, "null": BAD_CHANCE},
    )


class OrderSerializer(serializers.Serializer):
    ids = serializers.ListField(child=serializers.UUIDField())


class ReasonSerializer(serializers.Serializer):
    name = serializers.CharField(max_length=80, required=False, allow_blank=True)
    is_archived = serializers.BooleanField(required=False)


class StageBaseView(DealBaseView):
    def answer(self, status=200):
        """All stages, with how many open deals are in each."""
        counts = dict(
            Deal.objects.filter(workspace=self.workspace).order_by().values_list("stage_id").annotate(count=Count("id"))
        )
        rows = [
            {
                "id": str(stage.id),
                "key": stage.key,
                "name": stage.name,
                "color": stage.color,
                "chance": stage.chance,
                "kind": stage.kind,
                "takes_sent": stage.takes_sent,
                "count": counts.get(stage.id, 0),
            }
            for stage in deals.stages_of(self.workspace)
        ]
        return Response({"can_edit": self.money.is_admin, "stages": rows}, status=status)

    def stage(self, stage_id):
        return DealStage.objects.get(workspace=self.workspace, pk=stage_id)


class DealStagesEndpoint(StageBaseView):
    @allow_permission(TEAM, level="WORKSPACE")
    def get(self, request, slug):
        self.check_money()
        return self.answer()

    @allow_permission([ROLE.ADMIN], level="WORKSPACE")
    def post(self, request, slug):
        deals.add_stage(self.workspace, self.checked(StageSerializer))
        return self.answer(status=201)


class DealStageEndpoint(StageBaseView):
    @allow_permission([ROLE.ADMIN], level="WORKSPACE")
    def patch(self, request, slug, stage_id):
        deals.change_stage(self.stage(stage_id), self.checked(StageSerializer))
        return self.answer()

    @allow_permission([ROLE.ADMIN], level="WORKSPACE")
    def delete(self, request, slug, stage_id):
        deals.remove_stage(self.stage(stage_id), move_to=request.query_params.get("move_to"), by=request.user)
        return self.answer()


class DealStageOrderEndpoint(StageBaseView):
    @allow_permission([ROLE.ADMIN], level="WORKSPACE")
    def post(self, request, slug):
        deals.order_stages(self.workspace, self.checked(OrderSerializer)["ids"])
        return self.answer()


class ReasonBaseView(DealBaseView):
    def answer(self, status=200):
        used = set(
            LostReason.objects.filter(
                Exists(Deal.objects.filter(lost_reason=OuterRef("pk"))), workspace=self.workspace
            ).values_list("id", flat=True)
        )
        rows = [
            {
                "id": str(reason.id),
                "key": reason.key,
                "name": reason.name,
                "is_archived": reason.archived_at is not None,
                "is_used": reason.id in used,
            }
            for reason in deals.reasons_of(self.workspace)
        ]
        return Response({"can_edit": self.money.is_admin, "reasons": rows}, status=status)

    def reason(self, reason_id):
        return LostReason.objects.get(workspace=self.workspace, pk=reason_id)


class LostReasonsEndpoint(ReasonBaseView):
    @allow_permission(TEAM, level="WORKSPACE")
    def get(self, request, slug):
        self.check_money()
        return self.answer()

    @allow_permission([ROLE.ADMIN], level="WORKSPACE")
    def post(self, request, slug):
        deals.add_reason(self.workspace, self.checked(ReasonSerializer))
        return self.answer(status=201)


class LostReasonEndpoint(ReasonBaseView):
    @allow_permission([ROLE.ADMIN], level="WORKSPACE")
    def patch(self, request, slug, reason_id):
        deals.change_reason(self.reason(reason_id), self.checked(ReasonSerializer))
        return self.answer()

    @allow_permission([ROLE.ADMIN], level="WORKSPACE")
    def delete(self, request, slug, reason_id):
        """One that a deal was lost for is only archived, so the deal keeps it."""
        deals.remove_reason(self.reason(reason_id))
        return self.answer()
