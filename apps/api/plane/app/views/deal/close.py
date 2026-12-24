# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""The end of a deal: it's won or lost, and both can be taken back. And the start of the work after a win."""

# Django imports
from django.db import transaction

# Third party imports
from rest_framework import serializers, status
from rest_framework.response import Response

# Module imports
from plane.app.permissions import allow_permission
from plane.app.views.deal.base import TEAM, DealBaseView
from plane.app.views.deal.deal import texts
from plane.bgtasks.deal_task import start_work_task
from plane.db.models import StageKind
from plane.utils import deals
from plane.utils.deal_rules import DealError, check_not_started, running_start
from plane.utils.deal_start import check_answers, queue_start, start_choices, start_work


class FirstDaySerializer(serializers.Serializer):
    starts_on = serializers.DateField(error_messages=texts("Pick a date."))


class StartSerializer(FirstDaySerializer):
    # A project that's there already, or the name of a new one
    project_id = serializers.UUIDField(
        required=False, allow_null=True, error_messages=texts("Pick a project you work in that has no other client.")
    )
    project_name = serializers.CharField(required=False, allow_blank=True, default="")
    template_id = serializers.UUIDField(required=False, allow_null=True, error_messages=texts("Pick another template."))
    # Who fills the roles of the template: {role id: user id}
    roles = serializers.DictField(child=serializers.UUIDField(allow_null=True), default=dict)
    # Empty: the people of an existing project stay as they are, and a new one is led by whoever makes it
    lead_id = serializers.UUIDField(
        required=False, allow_null=True, error_messages=texts("Pick someone from the team.")
    )
    is_first_by_day = serializers.BooleanField(default=False)
    contact_ids = serializers.ListField(child=serializers.UUIDField(), default=list)


class WinSerializer(serializers.Serializer):
    # Yes to closing a proposal the client can still answer
    closes_proposal = serializers.BooleanField(default=False)


class StartBaseView(DealBaseView):
    def begin(self, deal_id, get_ready):
        """Do what was asked, or let a worker do it when there's a template to build.

        ``get_ready(deal)`` answers what ``start_work`` was asked, and the step before it that a worker repeats.
        """
        running = running_start(deal_id)
        if running and running.user_id == str(self.request.user.id):
            return self.job(running.job_id)
        with transaction.atomic():
            deal = self.deal_to_change(deal_id)
            data, before, options = get_ready(deal)
            # What was asked is checked before anything changes
            answers = check_answers(deal, by=self.request.user, data=data) if data else None
            if answers and answers.template_id:
                job_id = queue_start(deal, by=self.request.user, answers=answers)
                details = (str(deal.id), str(self.request.user.id), job_id, answers.as_text(), options)
                transaction.on_commit(lambda: start_work_task.delay(*details))
                return self.job(job_id)
            before()
            if answers:
                start_work(deal, by=self.request.user, answers=answers)
        return self.detail(deal_id)

    @staticmethod
    def job(job_id):
        return Response({"job_id": job_id}, status=status.HTTP_202_ACCEPTED)


class DealWinEndpoint(StartBaseView):
    @allow_permission(TEAM, level="WORKSPACE")
    def post(self, request, slug, deal_id):
        def get_ready(deal):
            options = self.checked(WinSerializer)
            deals.check_can_win(deal, **options)
            start = request.data.get("start") if isinstance(request.data, dict) else None
            data = self.checked(StartSerializer, data=start) if start is not None else None
            return data, lambda: deals.win_deal(deal, by=request.user, **options), options

        return self.begin(deal_id, get_ready)


class DealStartEndpoint(StartBaseView):
    @allow_permission(TEAM, level="WORKSPACE")
    def get(self, request, slug, deal_id):
        """What the form about the start can be filled in with."""
        deal = self.deals().get(pk=deal_id)
        self.check_change(deal)
        query = self.checked(FirstDaySerializer, data=request.query_params, partial=True)
        return Response(start_choices(deal, by=request.user, **query))

    @allow_permission(TEAM, level="WORKSPACE")
    def post(self, request, slug, deal_id):
        def get_ready(deal):
            if deal.stage.kind != StageKind.WON:
                raise DealError("This deal isn't won yet.")
            check_not_started(deal)
            return self.checked(StartSerializer), lambda: None, {}

        return self.begin(deal_id, get_ready)


class LoseSerializer(serializers.Serializer):
    reason_id = serializers.UUIDField(error_messages=texts("Pick a reason."))
    note = serializers.CharField(
        max_length=1000,
        allow_blank=True,
        default="",
        error_messages={"max_length": "Keep the note under 1,000 characters."},
    )


class DealLoseEndpoint(DealBaseView):
    @allow_permission(TEAM, level="WORKSPACE")
    def post(self, request, slug, deal_id):
        with transaction.atomic():
            deals.lose_deal(self.deal_to_change(deal_id), by=request.user, **self.checked(LoseSerializer))
        return self.detail(deal_id)


class DealReopenEndpoint(DealBaseView):
    @allow_permission(TEAM, level="WORKSPACE")
    def post(self, request, slug, deal_id):
        with transaction.atomic():
            deals.reopen_deal(self.deal_to_change(deal_id), by=request.user)
        return self.detail(deal_id)
