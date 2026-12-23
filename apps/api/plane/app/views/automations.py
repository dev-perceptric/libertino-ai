# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Rules that work on their own: the list, the builder and the switches."""

# Django imports
from django.db import transaction
from django.utils import timezone

# Third party imports
from rest_framework import serializers, status
from rest_framework.exceptions import NotFound, PermissionDenied
from rest_framework.response import Response

# Module imports
from plane.app.permissions import ROLE, allow_permission
from plane.app.views.base import BaseAPIView
from plane.db.models import Automation, AutomationSettings, AutomationState, RunState, Workspace
from plane.utils.automations import answers, history, rules, trial
from plane.utils.automations.access import Editor, visible_automations
from plane.utils.automations.answers import visible_runs
from plane.utils.automations.conditions import is_uuid
from plane.utils.automations.content import matches_data, names_for
from plane.utils.automations.errors import ContentError, RuleError
from plane.utils.automations.marks import seed
from plane.utils.automations.recipes import recipes_data
from plane.utils.client_portal import person_name
from plane.utils.modules import NeedsModule

TEAM = [ROLE.ADMIN, ROLE.MEMBER]


class AutomationBaseView(NeedsModule, BaseAPIView):
    module = "automations"

    def handle_exception(self, exc):
        if isinstance(exc, ContentError):
            return Response(exc.payload, status=status.HTTP_400_BAD_REQUEST)
        if isinstance(exc, RuleError):
            return Response(exc.payload, status=exc.status)
        return super().handle_exception(exc)

    @property
    def body(self):
        if not isinstance(self.request.data, dict):
            raise RuleError("We can't read what you sent. Try again.")
        return self.request.data

    def workspace(self, slug):
        return Workspace.objects.get(slug=slug)

    def rules(self, slug):
        """The rules this person can read."""
        return visible_automations(self.request.user, slug).select_related("workspace", "owner__avatar_asset")

    def editable_rule(self, slug, automation_id):
        automation = self.rules(slug).get(pk=automation_id)
        if not Editor(self.request.user, slug).can_edit(automation):
            raise PermissionDenied({"error": "You can't change this rule."})
        return automation

    def check_maker(self, slug):
        if not Editor(self.request.user, slug).can_create():
            raise PermissionDenied({"error": "You can't make rules here."})

    def query_id(self, name):
        value = self.request.query_params.get(name)
        return str(serializers.UUIDField().run_validation(value)) if value else None

    def one_rule(self, automation, editor, status=status.HTTP_200_OK):
        last_run = answers.last_runs(self.rules(editor.slug).filter(pk=automation.pk), editor).get(automation.id)
        return Response(answers.full_rule_data(automation, editor, last_run), status=status)


class AutomationsEndpoint(AutomationBaseView):
    @allow_permission(TEAM, level="WORKSPACE")
    def get(self, request, slug):
        editor, automations = Editor(request.user, slug), self.rules(slug)
        project_id = self.query_id("project")
        if project_id:
            if project_id not in editor.open_ids:
                raise NotFound({"error": "We can't find this project."})
            automations = automations.filter(is_everywhere=True) | automations.filter(
                project_ids__contains=[project_id]
            )
        last_runs = answers.last_runs(automations, editor)
        automations = list(automations)
        return Response(
            {
                "is_paused": AutomationSettings.objects.filter(workspace__slug=slug, is_paused=True).exists(),
                "can_create": editor.can_create(project_id),
                "names": names_for(automations, request.user, slug),
                "automations": [answers.rule_data(rule, editor, last_runs.get(rule.id)) for rule in automations],
            }
        )

    @allow_permission(TEAM, level="WORKSPACE")
    def post(self, request, slug):
        automation = rules.create(self.body, request.user, self.workspace(slug))
        return self.one_rule(automation, Editor(request.user, slug), status.HTTP_201_CREATED)


class AutomationEndpoint(AutomationBaseView):
    @allow_permission(TEAM, level="WORKSPACE")
    def get(self, request, slug, automation_id):
        return self.one_rule(self.rules(slug).get(pk=automation_id), Editor(request.user, slug))

    @allow_permission(TEAM, level="WORKSPACE")
    def patch(self, request, slug, automation_id):
        automation = rules.change(self.rules(slug).get(pk=automation_id), self.body, request.user)
        return self.one_rule(automation, Editor(request.user, slug))

    @allow_permission(TEAM, level="WORKSPACE")
    def delete(self, request, slug, automation_id):
        rules.delete(self.rules(slug).get(pk=automation_id), request.user)
        return Response(status=status.HTTP_204_NO_CONTENT)


class AutomationOptionsEndpoint(AutomationBaseView):
    @allow_permission(TEAM, level="WORKSPACE")
    def get(self, request, slug):
        return Response(answers.options_data(request.user, slug))


class AutomationRecipesEndpoint(AutomationBaseView):
    """Ready-made rules, for the whole workspace or for one project."""

    @allow_permission(TEAM, level="WORKSPACE")
    def get(self, request, slug):
        editor, project_id = Editor(request.user, slug), self.query_id("project")
        if project_id and project_id not in editor.open_ids:
            raise NotFound({"error": "We can't find this project."})
        if not editor.can_create(project_id):
            raise PermissionDenied({"error": "You can't make rules here."})
        return Response({"recipes": recipes_data(request.user, slug, project_id)})


class AutomationMatchesEndpoint(AutomationBaseView):
    """How many records a list on the clock would go through now."""

    @allow_permission(TEAM, level="WORKSPACE")
    def post(self, request, slug):
        self.check_maker(slug)
        return Response(matches_data(self.body, request.user, self.workspace(slug)))


class AutomationPreviewEndpoint(AutomationBaseView):
    """How a message would read, while someone writes it."""

    @allow_permission(TEAM, level="WORKSPACE")
    def post(self, request, slug):
        self.check_maker(slug)
        return Response(trial.preview(self.body, request.user, self.workspace(slug)))


class AutomationTestEndpoint(AutomationBaseView):
    """Try a rule on a real record. Nothing changes and nothing is sent."""

    @allow_permission(TEAM, level="WORKSPACE")
    def get(self, request, slug, automation_id):
        automation = self.editable_rule(slug, automation_id)
        return Response(trial.find_records(automation, request.user, request.query_params.get("search", "").strip()))

    @allow_permission(TEAM, level="WORKSPACE")
    def post(self, request, slug, automation_id):
        automation = self.editable_rule(slug, automation_id)
        rules.check_complete(automation)
        record_id = self.body.get("record_id")
        if record_id and not is_uuid(record_id):
            raise NotFound({"error": "We can't find this record. Pick another one."})
        if "send_to_me" in self.body:
            trial.send_to_me(automation, request.user, record_id, self.body["send_to_me"])
            return Response(status=status.HTTP_204_NO_CONTENT)
        return Response(trial.try_rule(automation, request.user, record_id))


class AutomationRunsEndpoint(AutomationBaseView):
    """What a rule did, newest first."""

    def number(self, name, default, first, last=None):
        value = self.request.query_params.get(name)
        if value is None:
            return default
        return serializers.IntegerField(min_value=first, max_value=last).run_validation(value)

    @allow_permission(TEAM, level="WORKSPACE")
    def get(self, request, slug, automation_id):
        automation = self.rules(slug).get(pk=automation_id)
        state = request.query_params.get("state")
        if state and state not in RunState.values:
            raise RuleError("That's not one of the choices. Pick another one.")
        page = history.runs_page(
            automation,
            Editor(request.user, slug),
            state=state,
            parent=self.query_id("parent"),
            limit=self.number("limit", 30, 1, 100),
            offset=self.number("offset", 0, 0),
        )
        return Response(page)


class RecordRunsEndpoint(AutomationBaseView):
    """What rules did with one record, for its history."""

    @allow_permission(TEAM, level="WORKSPACE")
    def get(self, request, slug):
        record_id = self.query_id("record_id")
        if not record_id:
            raise RuleError("Say which record you mean.")
        found = history.runs_on_record(request.user, slug, request.query_params.get("record_type"), record_id)
        if found is None:
            raise NotFound({"error": "We can't find this record."})
        return Response({"results": found})


class RunRetryEndpoint(AutomationBaseView):
    @allow_permission(TEAM, level="WORKSPACE")
    def post(self, request, slug, run_id):
        editor = Editor(request.user, slug)
        run = (
            visible_runs(editor)
            .filter(automation__in=self.rules(slug))
            .select_related("automation__workspace", "automation__owner")
            .get(pk=run_id)
        )
        if not editor.can_edit(run.automation):
            raise PermissionDenied({"error": "You can't change this rule."})
        return Response(history.runs_data([history.retry(run)], run.automation, editor)[0])


class AutomationSettingsEndpoint(AutomationBaseView):
    """The switch that pauses every rule at once."""

    def answer(self, slug, saved):
        return Response(
            {
                "is_paused": bool(saved and saved.is_paused),
                "paused_by": person_name(saved.paused_by) if saved and saved.is_paused else None,
                "paused_at": saved.paused_at if saved else None,
                "can_change": Editor(self.request.user, slug).is_admin,
            }
        )

    @allow_permission(TEAM, level="WORKSPACE")
    def get(self, request, slug):
        return self.answer(
            slug, AutomationSettings.objects.filter(workspace__slug=slug).select_related("paused_by").first()
        )

    @allow_permission([ROLE.ADMIN], level="WORKSPACE")
    def patch(self, request, slug):
        is_paused = self.body.get("is_paused")
        if not isinstance(is_paused, bool):
            raise RuleError("Pause the rules or start them again.")
        workspace = self.workspace(slug)
        AutomationSettings.objects.get_or_create(workspace=workspace)
        with transaction.atomic():
            saved = AutomationSettings.objects.select_for_update().get(workspace=workspace)
            if saved.is_paused != is_paused:
                saved.is_paused = is_paused
                saved.paused_by = request.user if is_paused else None
                saved.paused_at = timezone.now() if is_paused else None
                saved.save()
                if not is_paused:
                    self.leave_alone(workspace)
        return self.answer(slug, saved)

    def leave_alone(self, workspace):
        """What went over a line during the pause doesn't start anything afterwards."""
        on = Automation.objects.filter(workspace=workspace, state=AutomationState.ON)
        for automation in on.select_related("workspace", "owner"):
            seed(automation)
