# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Which clients someone on the team can open, and companies nobody works for yet."""

# Django imports
from django.db import IntegrityError, transaction
from django.db.models import Q

# Module imports
from plane.db.models import Budget, ClientCompany, ClientCompanyProject, ClientStage, Deal
from plane.utils.activity import record_activity
from plane.utils.client_portal import PortalError
from plane.utils.money import Money
from plane.utils.time_tracking import team_project_ids


def clients_for(user, slug):
    """Everyone sees the clients they work for: through a project, or a deal or budget they own."""
    money = Money(user, slug)
    clients = ClientCompany.objects.filter(workspace__slug=slug)
    if money.sees_all:
        return clients
    links = ClientCompanyProject.objects.filter(project_id__in=team_project_ids(user, slug))
    found = Q(pk__in=links.values("company_id"))
    if money.sees_some:
        for model in (Deal, Budget):
            found |= Q(pk__in=model.objects.filter(owner=user, workspace__slug=slug).values("client_id"))
    return clients.filter(found)


def make_lead(workspace, name, *, by):
    """A company nobody works for yet. It gets no project, and nobody there is invited."""
    name = " ".join(name.split())
    companies = ClientCompany.objects.filter(workspace=workspace, name__iexact=name)
    try:
        with transaction.atomic():
            if taken := companies.first():
                raise PortalError(_name_taken(taken, by, workspace), field="client_name")
            client = ClientCompany.objects.create(workspace=workspace, name=name, stage=ClientStage.LEAD)
    except IntegrityError:
        raise PortalError(_name_taken(companies.first(), by, workspace), field="client_name")
    record_activity(client, "created", actor=by)
    return client


def _name_taken(client, by, workspace):
    if client and not clients_for(by, workspace.slug).filter(pk=client.pk).exists():
        return "There's already a client with this name. Ask an admin to open it to you."
    return "You already have a client with this name. Pick them from the list."
