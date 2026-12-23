# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Closing projects and archiving clients."""

# Django imports
from django.db import transaction
from django.utils import timezone

# Module imports
from plane.app.permissions import ROLE, allow_permission
from plane.app.views.portal.team import ClientsBaseView
from plane.db.models import ClientCompany
from plane.utils.activity import record_activity


class ClientArchiveEndpoint(ClientsBaseView):
    """An archived client can't open the portal. Projects, hours and files stay with the team."""

    def set_archived(self, request, slug, company_id, archived):
        with transaction.atomic():
            company = ClientCompany.objects.select_for_update().get(pk=company_id, workspace__slug=slug)
            if bool(company.archived_at) != archived:
                company.archived_at = timezone.now() if archived else None
                company.save(update_fields=["archived_at", "updated_at"])
                record_activity(company, "closed" if archived else "reopened", actor=request.user)
        return self.company_response(slug, company_id)

    @allow_permission([ROLE.ADMIN], level="WORKSPACE")
    def post(self, request, slug, company_id):
        return self.set_archived(request, slug, company_id, True)

    @allow_permission([ROLE.ADMIN], level="WORKSPACE")
    def delete(self, request, slug, company_id):
        return self.set_archived(request, slug, company_id, False)
