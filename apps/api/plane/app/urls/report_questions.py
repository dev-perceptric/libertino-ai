# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

from django.urls import path

from plane.app.views.report_questions import QuestionEndpoint, QuestionsEndpoint

QUESTIONS = "workspaces/<str:slug>/reports/questions/"

urlpatterns = [
    path(QUESTIONS, QuestionsEndpoint.as_view(), name="report-questions"),
    path(f"{QUESTIONS}<slug:key>/", QuestionEndpoint.as_view(), name="report-question"),
]
