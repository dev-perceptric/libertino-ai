# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""AI help for the team. Guests and clients get none of it."""

# Python imports
from datetime import date

# Django imports
from django.db import transaction
from django.utils import timezone

# Third party imports
from rest_framework import serializers, status
from rest_framework.response import Response

# Module imports
from plane.app.permissions import ROLE, allow_permission
from plane.app.views.base import BaseAPIView
from plane.db.models import (
    AI_FEATURES,
    AIProvider,
    AISettings,
    AIUsage,
    ClientCompany,
    Project,
    Workspace,
)
from plane.license.utils.encryption import decrypt_data, encrypt_data
from plane.throttles.ai import AIRateThrottle
from plane.utils.ai import gate, providers
from plane.utils.ai.providers import AIError
from plane.utils.client_portal import person_name
from plane.utils.modules import NeedsModule
from plane.utils.time_tracking import is_workspace_admin, team_project_ids

TEAM = [ROLE.ADMIN, ROLE.MEMBER]
MODELS = ("quick_model", "strong_model")
PRICES = ("quick_input_price", "quick_output_price", "strong_input_price", "strong_output_price")


class SettingsError(ValueError):
    """A setting that can't be saved. ``field`` names it."""

    def __init__(self, field, message, code=None, status_code=status.HTTP_400_BAD_REQUEST):
        super().__init__(message)
        self.payload = {"error": message, "field": field, **({"code": code} if code else {})}
        self.status = status_code


class AIBaseView(NeedsModule, BaseAPIView):
    module = "ai"

    def handle_exception(self, exc):
        if isinstance(exc, (AIError, SettingsError)):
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
        serializer = AISettingsSerializer(data=request.data, partial=True)
        if not serializer.is_valid():
            raise SettingsError(*_first_error(serializer.errors))
        data = serializer.validated_data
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
                raise SettingsError(None, message, status_code=status.HTTP_409_CONFLICT)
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
                raise SettingsError(field, "One of these isn't in this workspace anymore. Reload the page.")
        return lists

    @staticmethod
    def apply(settings, data):
        """Put the new values on ``settings``, without saving."""
        provider = data.get("provider", settings.provider)
        if data.get("uses_server_key"):
            server = providers.server_key()
            if not server:
                raise SettingsError("uses_server_key", "This server doesn't have a key. Add your own.")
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
                raise SettingsError("api_key", message, status_code=status.HTTP_503_SERVICE_UNAVAILABLE)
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
                raise SettingsError("provider", "Pick a provider first.")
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
                raise SettingsError("api_key", "Add a key first.") from None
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
            raise SettingsError("api_key", "Add a key first.")
        for field in MODELS:
            if not getattr(settings, field):
                raise SettingsError(field, "Pick both models first.")
        for field in PRICES:
            if getattr(settings, field) is None:
                raise SettingsError(field, "Add a price for both models. The monthly limit needs them.")
        if settings.monthly_limit <= 0:
            raise SettingsError("monthly_limit", "The monthly limit has to be more than 0.")


def _about(field, error):
    """A provider's error, next to the setting it's about. The person reading it is the admin."""
    messages = {
        "bad_key": "The provider didn't accept this key. Check that you copied all of it, and paste it again.",
        "no_model": "This key can't use this model. Pick another one.",
    }
    is_theirs = error.code in messages
    return SettingsError(
        field,
        messages.get(error.code, error.payload["error"]),
        code=error.code,
        status_code=status.HTTP_400_BAD_REQUEST if is_theirs else error.status,
    )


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
            raise SettingsError("month", "That isn't a month. Use a date such as 2026-12-01.") from None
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
