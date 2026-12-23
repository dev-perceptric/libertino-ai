# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""The rules of a project's repeating work."""

# Third party imports
from rest_framework import serializers, status
from rest_framework.response import Response

# Module imports
from plane.app.permissions import ROLE, allow_permission
from plane.app.views.base import BaseAPIView
from plane.db.models import Issue, Project, RepeatRule
from plane.db.models.repeating_work import COPIES
from plane.utils.repeating_rules import (
    PAST,
    WRONG,
    RuleError,
    add_rule,
    change_rule,
    dates_after_change,
    made_from,
    next_dates,
    remove_rule,
    rules_data,
    set_up_rule,
    sorted_rules,
)

TEAM = [ROLE.ADMIN, ROLE.MEMBER]
MESSAGES = {"every": "Pick a number from 1 to 99.", "next_date": PAST}


class RulesQuerySerializer(serializers.Serializer):
    work_item = serializers.UUIDField(required=False)
    limit = serializers.IntegerField(min_value=1, max_value=200, default=50)
    offset = serializers.IntegerField(min_value=0, default=0)


class RhythmSerializer(serializers.Serializer):
    unit = serializers.ChoiceField(choices=RepeatRule.Unit.choices)
    every = serializers.IntegerField(min_value=1, max_value=99, default=1)
    # 0 is Monday
    weekdays = serializers.ListField(
        child=serializers.IntegerField(min_value=0, max_value=6), max_length=7, default=list
    )
    month_day = serializers.IntegerField(min_value=1, max_value=31, allow_null=True, default=None)
    # The first day from here on that fits is the one that counts
    next_date = serializers.DateField()
    ends_on = serializers.DateField(allow_null=True, default=None)

    def validate_weekdays(self, value):
        return sorted(set(value))


class RuleSerializer(RhythmSerializer):
    waits_for_last = serializers.BooleanField(default=False)
    copies = serializers.ListField(
        child=serializers.ChoiceField(choices=COPIES), max_length=len(COPIES), default=lambda: list(COPIES)
    )
    # Days between a copy's day and its due date
    due_after = serializers.IntegerField(min_value=0, max_value=365, allow_null=True, default=None)

    def validate_copies(self, value):
        return [key for key in COPIES if key in value]


class DatesQuerySerializer(RhythmSerializer):
    # A rule that's there already keeps its next date, unless someone picks another one
    rule = serializers.UUIDField(required=False)
    next_date = serializers.DateField(required=False)


class NewRuleSerializer(RuleSerializer):
    work_item = serializers.UUIDField()


class RuleChangeSerializer(RuleSerializer):
    paused = serializers.BooleanField(required=False)


def checked(serializer):
    if serializer.is_valid():
        return serializer.validated_data
    field = next(iter(serializer.errors))
    raise RuleError(MESSAGES.get(field, WRONG), field)


class RepeatRulesBaseView(BaseAPIView):
    def handle_exception(self, exc):
        if isinstance(exc, RuleError):
            return Response(exc.payload, status=exc.status_code)
        return super().handle_exception(exc)

    def rules(self, slug, project_id):
        return RepeatRule.readable_by(self.request.user, slug).filter(project_id=project_id)

    def rule_response(self, slug, project_id, rule_id, status_code=status.HTTP_200_OK):
        rule = self.rules(slug, project_id).select_related("issue", "created_by").get(pk=rule_id)
        return Response(rules_data([rule])[0], status=status_code)


class RepeatRulesEndpoint(RepeatRulesBaseView):
    @allow_permission(TEAM)
    def get(self, request, slug, project_id):
        query = RulesQuerySerializer(data=request.query_params)
        query.is_valid(raise_exception=True)
        query = query.validated_data
        rules, extra = self.rules(slug, project_id), {}
        if "work_item" in query:
            extra = {"made_from": made_from(rules, query["work_item"])}
            rules = rules.filter(issue_id=query["work_item"])
        page = sorted_rules(rules).select_related("issue", "created_by")
        page = list(page[query["offset"] : query["offset"] + query["limit"]])
        return Response({"results": rules_data(page), "total": rules.count(), **extra})

    @allow_permission(TEAM)
    def post(self, request, slug, project_id):
        data = checked(NewRuleSerializer(data=request.data))
        project = Project.objects.get(pk=project_id, workspace__slug=slug)
        issue = Issue.objects.get(pk=data["work_item"], project=project)
        # Leaves out drafts, archived work and requests nobody accepted yet
        if not Issue.issue_objects.filter(pk=issue.pk).exists():
            raise RuleError("This work item can't repeat. Pick one that's open.")
        rule = add_rule(project, issue, data, actor=request.user)
        return self.rule_response(slug, project_id, rule.id, status.HTTP_201_CREATED)


class RepeatRuleEndpoint(RepeatRulesBaseView):
    @allow_permission(TEAM)
    def patch(self, request, slug, project_id, rule_id):
        rule = self.rules(slug, project_id).get(pk=rule_id)
        data = checked(RuleChangeSerializer(data=request.data, partial=True))
        change_rule(rule.id, data, actor=request.user)
        return self.rule_response(slug, project_id, rule_id)

    @allow_permission(TEAM)
    def delete(self, request, slug, project_id, rule_id):
        remove_rule(self.rules(slug, project_id).get(pk=rule_id), actor=request.user)
        return Response(status=status.HTTP_204_NO_CONTENT)


class RepeatDatesEndpoint(RepeatRulesBaseView):
    """The next dates of a rule that isn't saved yet, or of one with changes that aren't."""

    @allow_permission(TEAM)
    def get(self, request, slug, project_id):
        data = checked(DatesQuerySerializer(data=request.query_params))
        if rule_id := data.pop("rule", None):
            rule = self.rules(slug, project_id).select_related("project").get(pk=rule_id)
            return Response({"dates": dates_after_change(rule, data)})
        if "next_date" not in data:
            raise RuleError(PAST, "next_date")
        project = Project.objects.get(pk=project_id, workspace__slug=slug)
        return Response({"dates": next_dates(set_up_rule(RepeatRule(project=project), data))})
