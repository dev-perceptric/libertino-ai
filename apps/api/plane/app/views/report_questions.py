# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Questions with an answer that's ready."""

# Third party imports
from rest_framework import serializers
from rest_framework.response import Response

# Module imports
from plane.app.permissions import allow_permission
from plane.app.views.reports import TEAM, DaySerializer, ReportsBaseView
from plane.utils.reporting.limits import TooSlow, limited_time
from plane.utils.reporting.periods import ReportError
from plane.utils.reporting.questions import (
    answer_data,
    asked_client,
    asked_period,
    clients_to_pick,
    find_question,
    questions_for,
)

# What someone waits for before it says to ask for less
ANSWER_SECONDS = 15
TOO_LONG = "This takes too long to work out. Pick a shorter period."


class AskedSerializer(DaySerializer):
    period = serializers.CharField(max_length=20, required=False)
    start = serializers.CharField(max_length=10, required=False)
    end = serializers.CharField(max_length=10, required=False)
    client = serializers.UUIDField(required=False)


class QuestionsBaseView(ReportsBaseView):
    def asked(self, request, slug, key):
        """The question, who asks it, and what about: its period and client."""
        serializer = AskedSerializer(data=request.query_params)
        serializer.is_valid(raise_exception=True)
        data = serializer.validated_data
        reader = self.reader(slug, data["today"], data["week_start"])
        question = find_question(key, reader)
        period = {
            **({"key": data["period"]} if "period" in data else {}),
            **{name: data[name] for name in ("start", "end") if name in data},
        }
        return (
            question,
            reader,
            asked_period(question, reader, period),
            asked_client(question, reader, data.get("client")),
        )

    @staticmethod
    def answer(question, reader, period, client):
        days = (period.start, period.end) if period else (None, None)
        try:
            with limited_time(ANSWER_SECONDS):
                return question.answer(reader, *days, client)
        except TooSlow:
            raise ReportError(TOO_LONG, "period")


class QuestionsEndpoint(ReportsBaseView):
    """The questions this person can open, in their order."""

    @allow_permission(TEAM, level="WORKSPACE")
    def get(self, request, slug):
        serializer = DaySerializer(data=request.query_params)
        serializer.is_valid(raise_exception=True)
        reader = self.reader(slug, **serializer.validated_data)
        return Response(
            [
                {
                    "key": question.key,
                    "group": question.group,
                    "needs_client": question.needs_client,
                    "has_period": question.has_period,
                }
                for question in questions_for(reader)
            ]
        )


class QuestionEndpoint(QuestionsBaseView):
    @allow_permission(TEAM, level="WORKSPACE")
    def get(self, request, slug, key):
        question, reader, period, client = self.asked(request, slug, key)
        if question.needs_client and client is None:
            return Response({"key": key, "needs_client": True, "clients": clients_to_pick(reader)})
        return Response(answer_data(question, reader, period, self.answer(question, reader, period, client)))
