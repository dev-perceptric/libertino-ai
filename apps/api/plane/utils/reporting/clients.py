# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Whose work it is, worked out by the database."""

# Python imports
from collections import defaultdict

# Django imports
from django.db.models import Case, F, FilteredRelation, Q, UUIDField, Value, When


def with_client(rows, clients, path):
    """Adds whose work a row is: the client the work item was given to, or else the project's only client.

    The same rule as ``ProjectClients.client_id``. It joins, because asking per row is ten times slower.
    """
    projects_of = defaultdict(list)
    for project_id, company_id in clients.only_client.items():
        projects_of[company_id].append(project_id)
    return rows.annotate(
        client_link=FilteredRelation(path, condition=Q(**{f"{path}__deleted_at__isnull": True}))
    ).annotate(
        client_key=Case(
            When(client_link__company_id__in=list(clients.companies), then=F("client_link__company_id")),
            *(
                When(project_id__in=projects, then=Value(company_id, output_field=UUIDField()))
                for company_id, projects in projects_of.items()
            ),
            default=None,
            output_field=UUIDField(),
        )
    )
