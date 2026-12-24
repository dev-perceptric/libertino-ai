# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Whose work it is, worked out by the database."""

# Python imports
from collections import defaultdict

# Django imports
from django.db.models import Case, F, FilteredRelation, Q, UUIDField, Value, When

# Module imports
from plane.db.models import TimeEntry


def with_client(rows, clients, path):
    """Adds whose work a row is: the client the work item was given to, or else the project's only client.

    Time on a budget is for the client of that budget, whatever the work item says. The same rules as
    ``ProjectClients`` and ``entries_with_client``. It joins, because asking per row is ten times slower.
    """
    projects_of, companies = defaultdict(list), list(clients.companies)
    is_time = rows.model is TimeEntry
    for project_id, company_id in clients.only_client.items():
        projects_of[company_id].append(project_id)
    return rows.annotate(
        client_link=FilteredRelation(path, condition=Q(**{f"{path}__deleted_at__isnull": True}))
    ).annotate(
        client_key=Case(
            *([When(service__budget__client__in=companies, then=F("service__budget__client_id"))] if is_time else []),
            When(client_link__company_id__in=companies, then=F("client_link__company_id")),
            *(
                When(project_id__in=projects, then=Value(company_id, output_field=UUIDField()))
                for company_id, projects in projects_of.items()
            ),
            default=None,
            output_field=UUIDField(),
        )
    )
