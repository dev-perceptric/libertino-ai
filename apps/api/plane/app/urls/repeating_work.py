# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

from django.urls import path

from plane.app.views.repeating_work import RepeatDatesEndpoint, RepeatRuleEndpoint, RepeatRulesEndpoint

RULES = "workspaces/<str:slug>/projects/<uuid:project_id>/repeat-rules/"

urlpatterns = [
    path(RULES, RepeatRulesEndpoint.as_view(), name="repeat-rules"),
    path(f"{RULES}dates/", RepeatDatesEndpoint.as_view(), name="repeat-dates"),
    path(f"{RULES}<uuid:rule_id>/", RepeatRuleEndpoint.as_view(), name="repeat-rule"),
]
