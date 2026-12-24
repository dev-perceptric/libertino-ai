# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Questions with an answer that's ready."""

# Python imports
from functools import partial
from urllib.parse import quote

# Django imports
from django.http import HttpResponse

# Third party imports
from rest_framework import serializers
from rest_framework.response import Response

# Module imports
from plane.app.permissions import allow_permission
from plane.app.views.reports import MAX_PAGE, TEAM, DaySerializer, ReportsBaseView
from plane.utils.reporting.behind import NO_LIST
from plane.utils.reporting.limits import TooSlow, limited_time
from plane.utils.reporting.periods import ReportError
from plane.utils.reporting.question_file import question_file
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


class QuestionRecordsSerializer(AskedSerializer):
    # The key of the row that was clicked. Empty: the total
    row = serializers.CharField(max_length=300, allow_blank=True, default="")
    column = serializers.CharField(max_length=50)
    # Which total, when there's one for each currency
    currency = serializers.CharField(max_length=3, required=False)
    limit = serializers.IntegerField(min_value=1, max_value=MAX_PAGE, default=50)
    offset = serializers.IntegerField(min_value=0, default=0)


class QuestionFileSerializer(AskedSerializer):
    name = serializers.CharField(max_length=100, allow_blank=True, default="")
    # The reader's own words for columns and values
    labels = serializers.DictField(default=dict)


def checked(serializer) -> dict:
    serializer.is_valid(raise_exception=True)
    return serializer.validated_data


class QuestionsBaseView(ReportsBaseView):
    def asked(self, slug, key, data):
        """The question, who asks it, and what about: its period and client."""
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
    def in_time(work, period, *others):
        """``work`` gets the days, and the rest of what was asked."""
        days = (period.start, period.end) if period else (None, None)
        try:
            with limited_time(ANSWER_SECONDS):
                return work(*days, *others)
        except TooSlow:
            raise ReportError(TOO_LONG, "period")

    def answer(self, question, reader, period, client):
        return self.in_time(partial(question.answer, reader), period, client)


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
        question, reader, period, client = self.asked(slug, key, checked(AskedSerializer(data=request.query_params)))
        if question.needs_client and client is None:
            return Response({"key": key, "needs_client": True, "clients": clients_to_pick(reader)})
        return Response(answer_data(question, reader, period, self.answer(question, reader, period, client)))


class QuestionRecordsEndpoint(QuestionsBaseView):
    """What a number in the table is made of."""

    @allow_permission(TEAM, level="WORKSPACE")
    def get(self, request, slug, key):
        data = checked(QuestionRecordsSerializer(data=request.query_params))
        question, reader, period, client = self.asked(slug, key, data)
        check_client(question, client)
        column = data["column"]
        if column not in question.records:
            raise ReportError(NO_LIST, "column")
        currency = data.get("currency") or reader.workspace.currency

        def look(first, last):
            behind = question.behind(reader, first, last, client, data["row"], column, currency)
            return behind.data(column, data["limit"], data["offset"])

        return Response(self.in_time(look, period))


class QuestionFileEndpoint(QuestionsBaseView):
    @allow_permission(TEAM, level="WORKSPACE")
    def post(self, request, slug, key):
        data = checked(QuestionFileSerializer(data=request.data))
        question, reader, period, client = self.asked(slug, key, data)
        check_client(question, client)
        answer = self.answer(question, reader, period, client)
        filename, content, content_type = question_file(answer, data["name"] or key, data["labels"])
        response = HttpResponse(content, content_type=content_type)
        response["Content-Disposition"] = f"attachment; filename*=UTF-8''{quote(filename)}"
        return response


def check_client(question, client):
    if question.needs_client and client is None:
        raise ReportError("Pick a client first.", "client")
