# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""AI help for the team. Guests and clients get none of it."""

# Python imports
import json
from datetime import date

# Django imports
from django.core.serializers.json import DjangoJSONEncoder
from django.db import transaction
from django.http import Http404
from django.utils import timezone

# Third party imports
from rest_framework import serializers, status
from rest_framework.exceptions import PermissionDenied
from rest_framework.response import Response

# Module imports
from plane.app.permissions import ROLE, allow_permission
from plane.app.views.base import BaseAPIView
from plane.bgtasks.issue_activities_task import issue_activity
from plane.bgtasks.issue_description_version_task import issue_description_version_task
from plane.bgtasks.webhook_task import model_activity
from plane.db.models import (
    AI_FEATURES,
    AIAction,
    AIProvider,
    AISettings,
    AIUsage,
    ClientCompany,
    Issue,
    Project,
    Proposal,
    ProposalState,
    Workspace,
)
from plane.license.utils.encryption import decrypt_data, encrypt_data
from plane.throttles.ai import AIRateThrottle
from plane.utils.ai import gate, history, providers, summary, update_draft, work_items, writing
from plane.utils.ai.providers import AIError
from plane.utils.client_portal import client_items, companies_for_project, person_name
from plane.utils.deals import can_change
from plane.utils.host import base_host
from plane.utils.modules import NeedsModule, module_on
from plane.utils.proposal_sending import OWNER_ONLY, SENT_STAYS
from plane.utils.time_tracking import is_workspace_admin, team_project_ids

TEAM = [ROLE.ADMIN, ROLE.MEMBER]
MODELS = ("quick_model", "strong_model")
PRICES = ("quick_input_price", "quick_output_price", "strong_input_price", "strong_output_price")


class FieldError(ValueError):
    """A value that can't be used. ``field`` names it, and the web app translates by ``code``."""

    def __init__(self, field, message, code="invalid", status_code=status.HTTP_400_BAD_REQUEST, provider=None):
        super().__init__(message)
        self.payload = {"error": message, "field": field, "code": code, **({"provider": provider} if provider else {})}
        self.status = status_code


class AIBaseView(NeedsModule, BaseAPIView):
    module = "ai"

    def handle_exception(self, exc):
        if isinstance(exc, (AIError, FieldError)):
            return Response(exc.payload, status=exc.status)
        return super().handle_exception(exc)


class AIQuestionView(AIBaseView):
    """An endpoint that asks the model."""

    throttle_classes = [AIRateThrottle]

    def throttled(self, request, wait):
        raise AIError("too_fast")


def price_field():
    return serializers.DecimalField(max_digits=10, decimal_places=4, min_value=0, allow_null=True)


class AISettingsSerializer(serializers.Serializer):
    is_on = serializers.BooleanField()
    provider = serializers.ChoiceField(choices=AIProvider.choices)
    uses_server_key = serializers.BooleanField()
    api_key = serializers.CharField(max_length=500, allow_blank=True)
    quick_model = serializers.CharField(max_length=200, allow_blank=True)
    strong_model = serializers.CharField(max_length=200, allow_blank=True)
    quick_input_price = price_field()
    quick_output_price = price_field()
    strong_input_price = price_field()
    strong_output_price = price_field()
    monthly_limit = serializers.DecimalField(max_digits=10, decimal_places=2, min_value=0)
    features = serializers.MultipleChoiceField(choices=AI_FEATURES)
    left_out_project_ids = serializers.ListField(child=serializers.UUIDField(), max_length=1000)
    left_out_client_ids = serializers.ListField(child=serializers.UUIDField(), max_length=1000)


def _first_error(errors):
    """The first field with a problem, and what's wrong with it."""
    field, problem = next(iter(errors.items()))
    while isinstance(problem, (list, dict)):
        problem = next(iter(problem.values() if isinstance(problem, dict) else problem))
    return field, str(problem)


def money(amount):
    """US dollars as text, so nothing is lost on the way."""
    return None if amount is None else f"{amount:f}"


def _ids(rows):
    return sorted(str(row) for row in rows)


def settings_data(settings, user, slug, is_admin):
    left_out_clients = _ids(settings.left_out_clients.values_list("id", flat=True))
    data = {
        "is_on": settings.is_on,
        "features": settings.features,
        "left_out_project_ids": _ids(gate.left_out_project_ids(settings) & team_project_ids(user, slug)),
        "left_out_client_ids": left_out_clients,
        "is_admin": is_admin,
    }
    if not is_admin:
        return data
    month = gate.month_of(settings.workspace)
    server = providers.server_key()
    return {
        **data,
        # What was picked. The next one is what comes along with a client
        "left_out_project_ids": _ids(settings.left_out_projects.values_list("id", flat=True)),
        "left_out_with_client_project_ids": _ids(gate.client_project_ids(settings)),
        "provider": settings.provider,
        "has_key": bool(settings.api_key),
        "key_added_at": settings.key_added_at,
        "uses_server_key": settings.uses_server_key,
        "server_provider": server[0] if server else None,
        **{field: getattr(settings, field) for field in MODELS},
        **{field: money(getattr(settings, field)) for field in PRICES},
        "monthly_limit": money(settings.monthly_limit),
        "spent": money(gate.spent(settings.workspace, month)),
        "month": month,
    }


class AISettingsEndpoint(AIBaseView):
    def respond(self, request, slug, settings):
        return Response(settings_data(settings, request.user, slug, is_workspace_admin(request.user, slug)))

    @allow_permission(TEAM, level="WORKSPACE")
    def get(self, request, slug):
        return self.respond(request, slug, gate.ai_settings(Workspace.objects.get(slug=slug)))

    @allow_permission([ROLE.ADMIN], level="WORKSPACE")
    def patch(self, request, slug):
        data = checked(AISettingsSerializer(data=request.data, partial=True))
        settings = gate.ai_settings(Workspace.objects.get(slug=slug))
        loaded_at = settings.updated_at
        lists = self.left_out(slug, data)
        self.apply(settings, data)
        self.check_with_provider(settings, data)
        self.check_ready(settings, data.get("is_on"))
        with transaction.atomic():
            # The provider took a moment to answer, and another admin may have saved in the meantime
            current = AISettings.objects.select_for_update().filter(pk=settings.pk, updated_at=loaded_at)
            if not current.exists():
                message = "Someone else changed these settings just now. Reload the page and try again."
                raise FieldError(None, message, "settings_changed", status.HTTP_409_CONFLICT)
            settings.save()
            for name, rows in lists.items():
                getattr(settings, name).set(rows)
        settings.refresh_from_db()
        return self.respond(request, slug, settings)

    @staticmethod
    def left_out(slug, data):
        """The picked projects and clients, all of this workspace."""
        lists = {}
        for name, field, model in (
            ("left_out_projects", "left_out_project_ids", Project),
            ("left_out_clients", "left_out_client_ids", ClientCompany),
        ):
            if field not in data:
                continue
            ids = set(data[field])
            lists[name] = list(model.objects.filter(pk__in=ids, workspace__slug=slug))
            if len(lists[name]) < len(ids):
                raise FieldError(field, "One of these isn't in this workspace anymore. Reload the page.", "not_here")
        return lists

    @staticmethod
    def apply(settings, data):
        """Put the new values on ``settings``, without saving."""
        provider = data.get("provider", settings.provider)
        if data.get("uses_server_key"):
            server = providers.server_key()
            if not server:
                raise FieldError("uses_server_key", "This server doesn't have a key. Add your own.", "no_server_key")
            provider = server[0]
        if provider != settings.provider:
            settings.provider = provider
            settings.is_on = settings.uses_server_key = False
            settings.api_key, settings.key_added_at = "", None
            for field in MODELS:
                setattr(settings, field, "")
            for field in PRICES:
                setattr(settings, field, None)
        settings.uses_server_key = data.get("uses_server_key", settings.uses_server_key)
        if "api_key" in data:
            key = data["api_key"]
            settings.api_key = encrypt_data(key)
            settings.key_added_at = timezone.now() if key else None
            if key and not settings.api_key:
                message = "We couldn't store the key safely, so it isn't saved. Please try again."
                raise FieldError("api_key", message, "key_not_stored", status.HTTP_503_SERVICE_UNAVAILABLE)
            if key:
                settings.uses_server_key = False
        for field in (*MODELS, *PRICES):
            if field in data:
                setattr(settings, field, data[field])
        if "features" in data:
            settings.features = [feature for feature in AI_FEATURES if feature in data["features"]]
        if "monthly_limit" in data and data["monthly_limit"] != settings.monthly_limit:
            settings.monthly_limit = data["monthly_limit"]
            # A new limit gets its own warning
            settings.warned_month = None
        if not (settings.uses_server_key or settings.api_key):
            settings.is_on = False
        settings.is_on = data.get("is_on", settings.is_on)

    @staticmethod
    def check_with_provider(settings, data):
        """Try a new key and new models now, so a mistake shows here and not at someone's work."""
        if data.get("api_key"):
            if not settings.provider:
                raise FieldError("provider", "Pick a provider first.", "provider_needed")
            try:
                providers.list_models(settings.provider, data["api_key"])
            except AIError as error:
                raise _about("api_key", error) from None
        has_new_key = bool(data.get("api_key") or data.get("uses_server_key"))
        tried = set()
        for field in MODELS:
            model = getattr(settings, field)
            if not model or model in tried or not (has_new_key or data.get(field)):
                continue
            tried.add(model)
            try:
                provider, key = gate.key_of(settings)
            except AIError:
                raise FieldError("api_key", "Add a key first.", "key_needed") from None
            try:
                providers.ask(
                    provider,
                    key,
                    model,
                    system="Answer with ok set to true.",
                    data={"text": "Say ok"},
                    schema=providers.shape(ok={"type": "boolean"}),
                    seconds=gate.QUICK_SECONDS,
                )
            except AIError as error:
                raise _about(field, error) from None

    @staticmethod
    def check_ready(settings, is_turning_on):
        """AI can't be on without everything it needs. Without prices, the limit couldn't stop anything."""
        if not settings.is_on:
            return
        if settings.uses_server_key:
            has_key = providers.server_key() is not None
        else:
            has_key = bool(decrypt_data(settings.api_key))
        if is_turning_on and not has_key:
            raise FieldError("api_key", "Add a key first.", "key_needed")
        for field in MODELS:
            if not getattr(settings, field):
                raise FieldError(field, "Pick both models first.", "models_needed")
        for field in PRICES:
            if getattr(settings, field) is None:
                message = "Add a price for both models. The monthly limit needs them."
                raise FieldError(field, message, "prices_needed")
        if settings.monthly_limit <= 0:
            raise FieldError("monthly_limit", "The monthly limit has to be more than 0.", "limit_needed")


def _about(field, error):
    """A provider's error, next to the setting it's about. The person reading it is the admin."""
    refusals = {
        "bad_key": (
            "key_refused",
            "The provider didn't accept this key. Check that you copied all of it, and paste it again.",
        ),
        "no_model": ("model_refused", "This key can't use this model. Pick another one."),
    }
    if error.code in refusals:
        code, message = refusals[error.code]
        return FieldError(field, message, code)
    return FieldError(field, error.payload["error"], error.code, error.status, error.payload.get("provider"))


class AIModelsEndpoint(AIBaseView):
    @allow_permission([ROLE.ADMIN], level="WORKSPACE")
    def get(self, request, slug):
        settings = gate.ai_settings(Workspace.objects.get(slug=slug))
        return Response({"models": providers.list_models(*gate.key_of(settings))})


class AIUsageEndpoint(AIBaseView):
    @allow_permission([ROLE.ADMIN], level="WORKSPACE")
    def get(self, request, slug):
        workspace = Workspace.objects.get(slug=slug)
        this_month = gate.month_of(workspace)
        try:
            month = date.fromisoformat(request.query_params.get("month") or this_month.isoformat()).replace(day=1)
        except ValueError:
            raise FieldError("month", "That isn't a month. Use a date such as 2026-12-01.") from None
        usage = AIUsage.objects.filter(workspace=workspace)
        months = {this_month, *usage.order_by().values_list("month", flat=True).distinct()}
        rows = usage.filter(month=month).select_related("person").order_by("-cost", "-questions", "id")
        return Response(
            {
                "month": month,
                "months": sorted(months, reverse=True),
                "limit": money(gate.ai_settings(workspace).monthly_limit),
                "cost": money(gate.spent(workspace, month)),
                "questions": sum(row.questions for row in rows),
                "rows": [
                    {
                        "person_id": str(row.person_id) if row.person_id else None,
                        "person": person_name(row.person),
                        "feature": row.feature,
                        "questions": row.questions,
                        "input_tokens": row.input_tokens,
                        "output_tokens": row.output_tokens,
                        "cost": money(row.cost),
                    }
                    for row in rows
                ],
            }
        )


class WriteSerializer(serializers.Serializer):
    action = serializers.ChoiceField(choices=writing.ACTIONS)
    html = serializers.CharField(allow_blank=True, trim_whitespace=False)
    place = serializers.ChoiceField(choices=("comment", "description", "page", "update", "proposal"))
    # Where the text is. A proposal has no project, so it has an id of its own
    project_id = serializers.UUIDField(required=False)
    proposal_id = serializers.UUIDField(required=False)
    work_item_id = serializers.UUIDField(required=False, allow_null=True)
    language = serializers.ChoiceField(choices=tuple(writing.LANGUAGES), required=False, allow_null=True)

    def validate(self, data):
        if data["action"] == writing.TRANSLATE and not data.get("language"):
            raise serializers.ValidationError({"language": "Pick a language."})
        where = "proposal_id" if data["place"] == "proposal" else "project_id"
        if where not in data:
            raise serializers.ValidationError({where: "This field is required."})
        if data["place"] == "proposal" and data["action"] == writing.ANSWER_CLIENT:
            raise serializers.ValidationError({"action": "Pick something else for a proposal."})
        if data["action"] == writing.ANSWER_CLIENT and not data.get("work_item_id"):
            raise serializers.ValidationError({"work_item_id": "Pick a work item."})
        return data


def checked(serializer):
    """The values someone sent, or the first thing that's wrong with them."""
    if not serializer.is_valid():
        raise FieldError(*_first_error(serializer.errors))
    return serializer.validated_data


class AIWriteEndpoint(AIQuestionView):
    @allow_permission(TEAM, level="WORKSPACE")
    def post(self, request, slug):
        data = checked(WriteSerializer(data=request.data))
        if data["place"] == "proposal":
            return self.for_proposal(request, slug, data)
        project_id = data["project_id"]
        settings = gate.check(request.user, slug, "writing", project_id=project_id)
        if data["action"] != writing.ANSWER_CLIENT:
            args = (data["action"], data["html"], data.get("language"), project_id)
            return Response(writing.rewrite(settings, request.user, *args))
        issue = Issue.objects.get(pk=data["work_item_id"], project_id=project_id, workspace__slug=slug)
        item = client_items().filter(issue=issue, is_shared=True).first()
        if item is None:
            raise AIError("not_shared")
        gate.check(request.user, slug, "writing", company_id=item.company_id)
        return Response(writing.answer_client(settings, request.user, item, data["html"]))

    def for_proposal(self, request, slug, data):
        """Only the text goes along: no price, no deal and no client."""
        if not module_on(slug, "sales"):
            raise Http404
        proposals = Proposal.readable_by(request.user, slug).select_related("deal__workspace")
        proposal = proposals.get(pk=data["proposal_id"])
        if not can_change(request.user, proposal.deal):
            raise PermissionDenied(OWNER_ONLY)
        settings = gate.check(request.user, slug, "writing")
        if settings.left_out_clients.filter(pk=proposal.deal.client_id).exists():
            raise AIError("left_out_client")
        if proposal.state != ProposalState.DRAFT:
            raise FieldError("proposal_id", SENT_STAYS)
        return Response(
            writing.rewrite(settings, request.user, data["action"], data["html"], data.get("language"), None)
        )


class SummarySerializer(serializers.Serializer):
    record_type = serializers.ChoiceField(choices=summary.RECORD_TYPES)
    record_id = serializers.UUIDField()
    period = serializers.ChoiceField(choices=summary.PERIODS, default=summary.LAST_VISIT)


class AISummaryEndpoint(AIQuestionView):
    @allow_permission(TEAM, level="WORKSPACE")
    def post(self, request, slug):
        data = checked(SummarySerializer(data=request.data))
        record_type, record_id = data["record_type"], data["record_id"]
        record, place = self.record(slug, record_type, record_id)
        settings = gate.check(request.user, slug, "summary", **place)
        return Response(summary.summarize(settings, request.user, record_type, record, data["period"]))

    @staticmethod
    def record(slug, record_type, record_id):
        """The record, and where it is. The gate checks who may open that."""
        if record_type == summary.CLIENT:
            return ClientCompany.objects.get(pk=record_id, workspace__slug=slug), {"company_id": record_id}
        if record_type == summary.PROJECT:
            project = Project.objects.select_related("workspace").get(pk=record_id, workspace__slug=slug)
            return project, {"project_id": project.id}
        issues = Issue.objects.filter(workspace__slug=slug, is_draft=False).select_related("workspace")
        issue = issues.get(pk=record_id)
        return issue, {"project_id": issue.project_id}


class UpdateDraftSerializer(serializers.Serializer):
    project_id = serializers.UUIDField()
    # The client who'll read it. Empty: the team
    company_id = serializers.UUIDField(required=False, allow_null=True)
    # The reader's own today. The server's can be a day off
    today = serializers.DateField()


class AIUpdateDraftEndpoint(AIQuestionView):
    @allow_permission(TEAM, level="WORKSPACE")
    def post(self, request, slug):
        data = checked(UpdateDraftSerializer(data=request.data))
        settings = gate.check(request.user, slug, "updates", project_id=data["project_id"])
        company = None
        if data.get("company_id"):
            company = companies_for_project(data["project_id"]).filter(pk=data["company_id"]).first()
            if company is None:
                raise FieldError("company_id", "Pick a client of this project.")
        project = Project.objects.get(pk=data["project_id"])
        return Response(update_draft.draft(settings, request.user, project, company, data["today"]))


class NotesSerializer(serializers.Serializer):
    project_id = serializers.UUIDField()
    notes = serializers.CharField(required=False, allow_blank=True)
    # Or a client's request, instead of notes
    request_issue_id = serializers.UUIDField(required=False, allow_null=True)

    def validate(self, data):
        if data.get("notes") is None and not data.get("request_issue_id"):
            raise serializers.ValidationError({"notes": "Add some notes."})
        return data


class AIWorkItemsEndpoint(AIQuestionView):
    @allow_permission(TEAM, level="WORKSPACE")
    def post(self, request, slug):
        data = checked(NotesSerializer(data=request.data))
        project_id, request_id = data["project_id"], data.get("request_issue_id")
        settings = gate.check(request.user, slug, "work_items", project_id=project_id)
        notes = data.get("notes") or ""
        if request_id:
            item = client_items().get(issue_id=request_id, project_id=project_id, workspace__slug=slug, is_request=True)
            gate.check(request.user, slug, "work_items", company_id=item.company_id)
            notes = work_items.request_text(item)
        project = Project.objects.get(pk=project_id)
        return Response(work_items.suggest(settings, request.user, project, notes, request_id))


class NewWorkItemSerializer(serializers.Serializer):
    name = serializers.CharField(max_length=work_items.MAX_NAME)
    text = serializers.CharField(max_length=work_items.MAX_ITEM_TEXT, allow_blank=True, default="")
    assignee_id = serializers.UUIDField(allow_null=True, default=None)
    target_date = serializers.DateField(allow_null=True, default=None)


class AddWorkItemsSerializer(serializers.Serializer):
    id = serializers.UUIDField()
    show_client = serializers.BooleanField(default=False)
    items = serializers.ListField(child=NewWorkItemSerializer(), min_length=1, max_length=50)


class AIAddWorkItemsEndpoint(AIBaseView):
    @allow_permission(TEAM, level="WORKSPACE")
    def post(self, request, slug):
        """Add what a person checked. Nothing is asked or sent here, so it also works when AI was just turned off."""
        data = checked(AddWorkItemsSerializer(data=request.data))
        actions = AIAction.objects.filter(kind="work_items", person=request.user, workspace__slug=slug)
        action = actions.select_related("project").get(
            pk=data["id"],
            project_id__in=team_project_ids(request.user, slug),
            project__archived_at__isnull=True,
            project__deleted_at__isnull=True,
        )
        try:
            made = work_items.add(action, request.user, data["items"], data["show_client"])
        except work_items.AddError as error:
            return Response(error.payload, status=error.status)
        for issue, fields in made:
            self.tell(request, slug, issue, fields)
        key = action.project.identifier
        added = [{"id": str(issue.id), "key": f"{key}-{issue.sequence_id}", "name": issue.name} for issue, _ in made]
        return Response({"added": added}, status=status.HTTP_201_CREATED)

    @staticmethod
    def tell(request, slug, issue, fields):
        """The same history, notifications and webhooks as any new work item."""
        origin = base_host(request=request, is_app=True)
        issue_activity.delay(
            type="issue.activity.created",
            requested_data=json.dumps(fields, cls=DjangoJSONEncoder),
            actor_id=str(request.user.id),
            issue_id=str(issue.id),
            project_id=str(issue.project_id),
            current_instance=None,
            epoch=int(timezone.now().timestamp()),
            notification=True,
            origin=origin,
        )
        model_activity.delay(
            model_name="issue",
            model_id=str(issue.id),
            requested_data=fields,
            current_instance=None,
            actor_id=str(request.user.id),
            slug=slug,
            origin=origin,
        )
        issue_description_version_task.delay(
            updated_issue=json.dumps(fields, cls=DjangoJSONEncoder),
            issue_id=str(issue.id),
            user_id=str(request.user.id),
            is_creating=True,
        )


class RecordSerializer(serializers.Serializer):
    record_type = serializers.ChoiceField(choices=history.RECORD_TYPES)
    record_id = serializers.UUIDField()


class MarksSerializer(RecordSerializer):
    limit = serializers.IntegerField(min_value=1, max_value=100, default=50)
    offset = serializers.IntegerField(min_value=0, default=0)


class AIActionsEndpoint(AIBaseView):
    @allow_permission(TEAM, level="WORKSPACE")
    def get(self, request, slug):
        """Where AI helped on one record, and who checked it. Never what was suggested."""
        data = checked(MarksSerializer(data=request.query_params))
        rows = history.marks(data["record_type"], data["record_id"], request.user, slug).select_related("person")
        page = rows[data["offset"] : data["offset"] + data["limit"]]
        results = [
            {"kind": row.kind, "person": person_name(row.person), "accepted_at": row.accepted_at} for row in page
        ]
        return Response({"total": rows.count(), "results": results})


class AIActionEndpoint(AIBaseView):
    @allow_permission(TEAM, level="WORKSPACE")
    def patch(self, request, slug, action_id):
        """Someone put a suggestion in a record of theirs."""
        data = checked(RecordSerializer(data=request.data))
        # Work items from notes are marked while they're added, and a summary isn't put anywhere
        actions = AIAction.objects.filter(feature__in=("writing", "updates"))
        action = actions.get(pk=action_id, person=request.user, workspace__slug=slug)
        history.accept(action, data["record_type"], data["record_id"], request.user, slug)
        return Response(status=status.HTTP_204_NO_CONTENT)
