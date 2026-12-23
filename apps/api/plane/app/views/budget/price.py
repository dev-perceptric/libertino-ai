# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Kinds of work and rate cards: what to start a line from."""

# Django imports
from django.db import IntegrityError, transaction
from django.db.models import Max
from django.utils import timezone

# Third party imports
from rest_framework import serializers, status
from rest_framework.exceptions import PermissionDenied
from rest_framework.response import Response

# Module imports
from plane.app.permissions import allow_permission
from plane.app.views.budget.base import TEAM, BudgetBaseView, ConflictError, amount_text, check_price, refuse
from plane.db.models import ClientCompany, KindOfWork, PriceUnit, RateCard, RateLine, Service, Workspace
from plane.utils.budget_repricing import reprice_client

STARTING_KINDS = ["Design", "Development", "Writing", "Project management"]


class KindSerializer(serializers.Serializer):
    name = serializers.CharField(max_length=80)
    price = serializers.DecimalField(max_digits=14, decimal_places=2, min_value=0, allow_null=True, required=False)
    is_archived = serializers.BooleanField(required=False)


class MergeSerializer(serializers.Serializer):
    into = serializers.UUIDField()


class RateLineSerializer(serializers.Serializer):
    name = serializers.CharField(max_length=200)
    # Empty: the card of the workspace. A line stays on the card it was made for
    client_id = serializers.UUIDField(allow_null=True, required=False)
    kind_id = serializers.UUIDField(allow_null=True, required=False)
    unit = serializers.ChoiceField(choices=PriceUnit.choices, required=False)
    price = serializers.DecimalField(max_digits=14, decimal_places=2, min_value=0)


class HourlyRateSerializer(serializers.Serializer):
    client_id = serializers.UUIDField()
    # The same size as on the Clients page
    hourly_rate = serializers.DecimalField(max_digits=9, decimal_places=2, min_value=0, allow_null=True)
    # Yes to new amounts for hours that were worked already
    is_confirmed = serializers.BooleanField(default=False)


class PriceBaseView(BudgetBaseView):
    """Prices are for people who make budgets. Changing them is for those who see every amount."""

    def check_can_change(self):
        if not self.money.sees_all:
            raise PermissionDenied("Ask an admin to change the prices.")

    def kinds(self, slug):
        """A workspace starts with a few kinds of work, so nobody begins with an empty list."""
        kinds = KindOfWork.objects.filter(workspace__slug=slug)
        if not KindOfWork.all_objects.filter(workspace__slug=slug).exists():
            with transaction.atomic():
                # Two people can need the list for the first time at the same moment
                workspace = Workspace.objects.select_for_update().get(slug=slug)
                if not KindOfWork.all_objects.filter(workspace=workspace).exists():
                    for name in STARTING_KINDS:
                        KindOfWork.objects.create(workspace=workspace, name=name)
        return kinds

    def kinds_data(self, slug):
        currency = Workspace.objects.values_list("currency", flat=True).get(slug=slug)
        return [
            {
                "id": str(kind.id),
                "name": kind.name,
                "is_archived": kind.archived_at is not None,
                **({"price": amount_text(kind.price, currency)} if self.money.sees_some else {}),
            }
            for kind in self.kinds(slug)
        ]

    def respond_with_kinds(self, slug, status_code=status.HTTP_200_OK):
        return Response(
            {"can_edit": self.money.sees_all, "kinds": self.kinds_data(slug)},
            status=status_code,
        )


class KindsOfWorkEndpoint(PriceBaseView):
    @allow_permission(TEAM, level="WORKSPACE")
    def get(self, request, slug):
        return self.respond_with_kinds(slug)

    @allow_permission(TEAM, level="WORKSPACE")
    def post(self, request, slug):
        self.check_can_change()
        # The four to start with come first
        self.kinds(slug)
        serializer = KindSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        save_kind(KindOfWork(workspace=Workspace.objects.get(slug=slug)), serializer.validated_data)
        return self.respond_with_kinds(slug, status.HTTP_201_CREATED)


def save_kind(kind, data):
    kind.name = data.get("name", kind.name)
    kind.price = data.get("price", kind.price)
    if "is_archived" in data:
        kind.archived_at = (kind.archived_at or timezone.now()) if data["is_archived"] else None
    check_price(kind.price, kind.workspace.currency)
    try:
        with transaction.atomic():
            kind.save()
    except IntegrityError:
        refuse("You already have this kind of work.", field="name")


class KindOfWorkEndpoint(PriceBaseView):
    @allow_permission(TEAM, level="WORKSPACE")
    def patch(self, request, slug, kind_id):
        self.check_can_change()
        kind = self.kinds(slug).get(pk=kind_id)
        serializer = KindSerializer(data=request.data, partial=True)
        serializer.is_valid(raise_exception=True)
        save_kind(kind, serializer.validated_data)
        return self.respond_with_kinds(slug)


class MergeKindEndpoint(PriceBaseView):
    @allow_permission(TEAM, level="WORKSPACE")
    def post(self, request, slug, kind_id):
        """Move everything over to another kind, also on finished budgets."""
        self.check_can_change()
        serializer = MergeSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        kind = self.kinds(slug).get(pk=kind_id)
        into = self.kinds(slug).exclude(pk=kind_id).filter(pk=serializer.validated_data["into"]).first()
        if into is None:
            refuse("Pick another kind of work.", field="into")
        with transaction.atomic():
            Service.objects.filter(kind=kind).update(kind=into)
            RateLine.objects.filter(kind=kind).update(kind=into)
            kind.delete()
        return self.respond_with_kinds(slug)


def rate_line_data(line, currency):
    return {
        "id": str(line.id),
        "name": line.name,
        "kind_id": str(line.kind_id) if line.kind_id else None,
        "unit": line.unit,
        "price": amount_text(line.price, currency),
    }


class RateCardsEndpoint(PriceBaseView):
    @allow_permission(TEAM, level="WORKSPACE")
    def get(self, request, slug):
        return self.respond_with_cards(slug)

    @allow_permission(TEAM, level="WORKSPACE")
    def patch(self, request, slug):
        """A client's hourly rate, the first price on their card."""
        self.check_can_change()
        serializer = HourlyRateSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        data = serializer.validated_data
        with transaction.atomic():
            clients = ClientCompany.objects.select_related("workspace").select_for_update(of=("self",))
            client = clients.get(pk=data["client_id"], workspace__slug=slug)
            check_price(data["hourly_rate"], client.pays_in, field="hourly_rate")
            repricing = reprice_client(client, lambda: setattr(client, "hourly_rate", data["hourly_rate"]))
            if repricing.rows and not data["is_confirmed"]:
                raise ConflictError(**repricing.question)
            client.save(update_fields=["hourly_rate", "updated_at", "updated_by"])
            repricing.record(actor=request.user)
        return self.respond_with_cards(slug)

    def respond_with_cards(self, slug, status_code=status.HTTP_200_OK):
        """The card of the workspace first, then one for each client."""
        if not self.money.sees_all:
            raise PermissionDenied("Ask an admin if you need to see the prices.")
        workspace = Workspace.objects.get(slug=slug)
        cards = RateCard.objects.filter(workspace=workspace).prefetch_related("lines")
        lines = {card.client_id: list(card.lines.all()) for card in cards}
        clients = ClientCompany.objects.filter(workspace=workspace).select_related("workspace").order_by("name")
        return Response(
            [
                {
                    "client_id": None,
                    "client_name": None,
                    "currency": workspace.currency,
                    "hourly_rate": None,
                    "lines": [rate_line_data(line, workspace.currency) for line in lines.get(None, [])],
                },
                *(
                    {
                        "client_id": str(client.id),
                        "client_name": client.name,
                        "currency": client.pays_in,
                        "hourly_rate": amount_text(client.hourly_rate, client.pays_in),
                        "lines": [rate_line_data(line, client.pays_in) for line in lines.get(client.id, [])],
                    }
                    for client in clients
                ),
            ],
            status=status_code,
        )


class RateLinesEndpoint(RateCardsEndpoint):
    http_method_names = ["post", "options"]

    @allow_permission(TEAM, level="WORKSPACE")
    def post(self, request, slug):
        self.check_can_change()
        serializer = RateLineSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        data = serializer.validated_data
        with transaction.atomic():
            workspace = Workspace.objects.select_for_update().get(slug=slug)
            client_id = data.get("client_id")
            client = ClientCompany.objects.get(pk=client_id, workspace=workspace) if client_id else None
            card, _ = RateCard.objects.get_or_create(workspace=workspace, client=client)
            last = card.lines.aggregate(last=Max("sort_order"))["last"] or 0
            save_rate_line(RateLine(card=card, sort_order=last + 1), data)
        return self.respond_with_cards(slug, status.HTTP_201_CREATED)


class RateLineEndpoint(RateCardsEndpoint):
    http_method_names = ["patch", "delete", "options"]

    def get_line(self, slug, line_id):
        self.check_can_change()
        lines = RateLine.objects.select_related("card__workspace", "card__client__workspace")
        return lines.get(pk=line_id, card__workspace__slug=slug)

    @allow_permission(TEAM, level="WORKSPACE")
    def patch(self, request, slug, line_id):
        line = self.get_line(slug, line_id)
        serializer = RateLineSerializer(data=request.data, partial=True)
        serializer.is_valid(raise_exception=True)
        save_rate_line(line, serializer.validated_data)
        return self.respond_with_cards(slug)

    @allow_permission(TEAM, level="WORKSPACE")
    def delete(self, request, slug, line_id):
        self.get_line(slug, line_id).delete()
        return self.respond_with_cards(slug)


def save_rate_line(line, data):
    for field in ("name", "unit", "price"):
        setattr(line, field, data.get(field, getattr(line, field)))
    if "kind_id" in data and data["kind_id"] != line.kind_id:
        kinds = KindOfWork.objects.filter(workspace_id=line.card.workspace_id, archived_at__isnull=True)
        if data["kind_id"] and not kinds.filter(pk=data["kind_id"]).exists():
            refuse("Pick a kind of work from the list.", field="kind_id")
        line.kind_id = data["kind_id"]
    client = line.card.client
    check_price(line.price, client.pays_in if client else line.card.workspace.currency)
    line.save()


class LineSuggestionsEndpoint(PriceBaseView):
    @allow_permission(TEAM, level="WORKSPACE")
    def get(self, request, slug, budget_id):
        """Lines to start from: the client's prices first, then the workspace's, then kinds of work."""
        budget = self.budget_to_change(budget_id, is_locked_when_finished=False)
        client = budget.client
        kinds = list(self.kinds(slug).filter(archived_at__isnull=True))
        kind_ids = {kind.id for kind in kinds}
        by_name = {kind.name.lower(): kind.id for kind in kinds}
        cards = {
            card.client_id: list(card.lines.all())
            for card in RateCard.objects.filter(workspace=budget.workspace).prefetch_related("lines")
        }
        rows = [
            *((line.name, line.kind_id, line.unit, line.price, client.pays_in) for line in cards.get(client.id, [])),
            *(
                (line.name, line.kind_id, line.unit, line.price, budget.workspace.currency)
                for line in cards.get(None, [])
            ),
            *((kind.name, kind.id, PriceUnit.HOUR, kind.price, budget.workspace.currency) for kind in kinds),
        ]
        suggestions, names = [], set()
        for name, kind_id, unit, price, currency in rows:
            if name.lower() in names:
                continue
            names.add(name.lower())
            # A price called "Design" is for that kind of work, also when nobody said so
            kind_id = kind_id if kind_id in kind_ids else by_name.get(name.lower())
            suggestions.append(
                {
                    "name": name,
                    "kind_id": str(kind_id) if kind_id else None,
                    "unit": unit,
                    # A price in another currency says nothing here
                    "price": amount_text(price, currency) if currency == budget.currency else None,
                }
            )
        return Response(suggestions)
