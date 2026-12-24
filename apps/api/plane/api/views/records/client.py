# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

# Django imports
from django.db.models import Q

# Third party imports
from rest_framework import serializers
from rest_framework.response import Response

# Module imports
from plane.api.views.records.base import PAGE, READ_ONLY, TEAM, KeyView, Shape
from plane.app.permissions import allow_permission
from plane.app.views.portal.team import ClientEndpoint, ClientLeadsEndpoint
from plane.db.models import ClientStage, Workspace
from plane.utils.api import asked_page
from plane.utils.openapi.decorators import record_docs
from plane.utils.planning.access import PlanAccess

CLIENT = Shape(
    *("id", "name", "stage", "website", "phone", "owner_id", "archived_at", "created_at"), lists=["project_ids"]
)


class FiltersSerializer(serializers.Serializer):
    search = serializers.CharField(max_length=100, required=False, allow_blank=True)
    stage = serializers.ChoiceField(choices=ClientStage.choices, required=False)


class ClientView(KeyView):
    """A client of the app holds rates, notes and the invitations of its people, so this has rows of its own."""

    shape = CLIENT
    http_method_names = READ_ONLY

    def rows(self, slug, companies):
        """Only projects this person may know about: a private one doesn't show that it's there."""
        projects = PlanAccess(self.request.user, Workspace.objects.get(slug=slug)).projects()
        known = set(projects.values_list("id", flat=True))
        return [
            {
                "id": str(company.id),
                "name": company.name,
                "stage": str(company.stage),
                "website": company.website,
                "phone": company.phone,
                "owner_id": str(company.owner_id) if company.owner_id else None,
                "project_ids": sorted(
                    str(row.project_id) for row in company.company_projects.all() if row.project_id in known
                ),
                "archived_at": company.archived_at,
                "created_at": company.created_at,
            }
            for company in companies
        ]

    def company_response(self, slug, company_id, status_code=200):
        [row] = self.rows(slug, [self.companies(slug).get(pk=company_id)])
        return Response(row, status=status_code)


class ClientsAPI(ClientView, ClientLeadsEndpoint):
    http_method_names = [*READ_ONLY, "post"]
    takes = {"post": frozenset({"name"})}
    reads = PAGE | {"search", "stage"}

    @record_docs(operation_id="list_clients", summary="List clients")
    @allow_permission(TEAM, level="WORKSPACE")
    def get(self, request, slug):
        page, asked = asked_page(request), self.checked(FiltersSerializer, data=request.query_params)
        companies = self.companies(slug)
        if search := asked.get("search", "").strip():
            companies = companies.filter(Q(name__icontains=search) | Q(website__icontains=search))
        if "stage" in asked:
            companies = companies.filter(stage=asked["stage"])
        rows = self.rows(slug, companies.order_by("name", "id")[page])
        return Response({"results": rows, "total": companies.count()})


class ClientAPI(ClientView, ClientEndpoint):
    # Rates, notes and what the portal shows are only changed in the app
    http_method_names = [*READ_ONLY, "patch"]
    takes = {"patch": frozenset({"stage", "website", "phone", "owner_id"})}

    @record_docs(operation_id="get_client", summary="Get a client")
    @allow_permission(TEAM, level="WORKSPACE")
    def get(self, request, slug, company_id):
        return self.company_response(slug, company_id)
