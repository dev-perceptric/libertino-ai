# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""The dates of a project that matter, the work behind them, and which client sees them."""

# Django imports
from django.db.models import Count, Exists, F, OuterRef, Prefetch, Q

# Third party imports
from rest_framework import serializers

# Module imports
from plane.db.models import (
    ClientCompanyProject,
    Issue,
    Milestone,
    MilestoneState,
    MilestoneWorkItem,
)
from plane.utils.activity import changes_between, record_activity
from plane.utils.client_portal import PortalError, companies_for_project

MAX_WORK_ITEMS = 200
WRONG_CLIENT = "This client isn't in this project."
WRONG_WORK_ITEM = "One of these work items isn't in this project."
ERROR_CODES = ("required", "null", "blank", "invalid", "invalid_choice", "max_length", "not_a_list", "datetime")


def says(message, **others):
    """The one text a field answers with, whatever is wrong with it."""
    return {"error_messages": {**dict.fromkeys(ERROR_CODES, message), **others}}


class MilestoneSerializer(serializers.Serializer):
    name = serializers.CharField(max_length=120, **says("Give the milestone a name of up to 120 characters."))
    date = serializers.DateField(**says("Pick a date for this milestone."))
    color = serializers.RegexField(r"\A#[0-9a-fA-F]{6}\Z", required=False, **says("Pick one of the colors."))
    state = serializers.ChoiceField(MilestoneState.choices, required=False, **says("A milestone is planned or done."))
    # The client who sees it. Empty: only the team
    company_id = serializers.UUIDField(required=False, allow_null=True, **says(WRONG_CLIENT))
    # All of the linked work, not only what's new
    work_item_ids = serializers.ListField(
        child=serializers.UUIDField(**says(WRONG_WORK_ITEM)),
        max_length=MAX_WORK_ITEMS,
        required=False,
        **says(WRONG_WORK_ITEM, max_length=f"Link up to {MAX_WORK_ITEMS} work items."),
    )


def clean(serializer):
    """The checked input, or the first thing that's wrong with it as a ``PortalError``."""
    if serializer.is_valid():
        return serializer.validated_data
    error = serializer.errors
    while not isinstance(error, str):
        error = next(iter(error.values() if isinstance(error, dict) else error))
    raise PortalError(error)


def project_clients(project_id):
    """The clients of a project, with how many people of each have joined the portal."""
    joined = Q(contacts__deleted_at__isnull=True, contacts__user__is_active=True)
    companies = companies_for_project(project_id).annotate(people=Count("contacts__user", filter=joined, distinct=True))
    return [{"id": str(company.id), "name": company.name, "people": company.people} for company in companies]


def shown_links():
    """Links to work the project still has. Archived work keeps its link and comes back with it."""
    return (
        MilestoneWorkItem.objects.filter(
            issue__project_id=F("project_id"),
            issue__deleted_at__isnull=True,
            issue__archived_at__isnull=True,
            issue__is_draft=False,
        )
        .select_related("issue__state", "issue__project")
        .order_by("issue__sequence_id")
    )


def team_milestones(project_id, slug):
    """Milestones with everything ``milestone_data`` reads."""
    return (
        Milestone.objects.filter(project_id=project_id, workspace__slug=slug)
        .select_related("company")
        .annotate(
            is_shared=Exists(
                ClientCompanyProject.objects.filter(
                    company=OuterRef("company"), project=OuterRef("project"), company__deleted_at__isnull=True
                )
            )
        )
        .prefetch_related(Prefetch("links", queryset=shown_links()))
    )


def state_group(issue):
    return issue.state.group if issue.state else None


def work_item_key(issue):
    return f"{issue.project.identifier}-{issue.sequence_id}"


def milestone_data(milestone):
    links = milestone.links.all()
    groups = [state_group(link.issue) for link in links]
    return {
        "id": str(milestone.id),
        "name": milestone.name,
        "date": milestone.date,
        "color": milestone.color,
        "state": milestone.state,
        # A client who left the project can't see it anymore
        "company_id": str(milestone.company_id) if milestone.is_shared else None,
        "company_name": milestone.company.name if milestone.is_shared else None,
        "work": {"done": groups.count("completed"), "total": len(groups)},
        "items": [
            {
                "id": str(link.issue_id),
                "key": work_item_key(link.issue),
                "name": link.issue.name,
                "is_done": group == "completed",
            }
            for link, group in zip(links, groups)
        ],
        "asks_done": False,
    }


def milestones_data(project_id, slug):
    return [milestone_data(milestone) for milestone in team_milestones(project_id, slug)]


def history_values(milestone):
    """What the history of a milestone compares, in words people know."""
    return {
        "name": milestone.name,
        "date": milestone.date.isoformat(),
        "color": milestone.color,
        "state": str(milestone.state),
        "client": milestone.company.name if milestone.company else None,
        "work_items": [work_item_key(link.issue) for link in shown_links().filter(milestone=milestone)],
    }


def link_work_items(milestone, issue_ids):
    """Make these the linked work. Links that stay aren't touched, and neither are those nobody can see."""
    wanted = set(issue_ids)
    linked = set(milestone.links.values_list("issue_id", flat=True))
    new = wanted - linked
    known = Issue.issue_objects.filter(id__in=new, project_id=milestone.project_id, workspace_id=milestone.workspace_id)
    if known.count() != len(new):
        raise PortalError(WRONG_WORK_ITEM)
    # Archived work isn't in the list people see, so leaving it out says nothing about it
    dropped = shown_links().filter(milestone=milestone).exclude(issue_id__in=wanted).values_list("id", flat=True)
    MilestoneWorkItem.objects.filter(id__in=list(dropped)).delete()
    MilestoneWorkItem.objects.bulk_create(
        MilestoneWorkItem(
            milestone=milestone, issue_id=issue_id, project_id=milestone.project_id, workspace_id=milestone.workspace_id
        )
        for issue_id in new
    )


def save_milestone(milestone, data, *, actor, slug):
    """Save checked input (see ``MilestoneSerializer``). Returns how many people at the client get a message.

    Call it in a transaction, and lock a milestone that exists already.
    """
    is_new = milestone._state.adding
    before = {} if is_new else history_values(milestone)
    clients = [client["id"] for client in project_clients(milestone.project_id)]
    if data.get("company_id") and str(data["company_id"]) not in clients:
        raise PortalError(WRONG_CLIENT)
    if is_new and "company_id" not in data and len(clients) == 1:
        milestone.company_id = clients[0]
    for field in ("name", "date", "color", "state", "company_id"):
        if field in data:
            setattr(milestone, field, data[field])
    milestone.save()
    if "work_item_ids" in data:
        link_work_items(milestone, data["work_item_ids"])
    if is_new:
        record_activity(milestone, "created", actor=actor)
        return 0
    changes = changes_between(before, history_values(milestone))
    if changes:
        is_reached = any(change.field == "state" and change.new == MilestoneState.DONE for change in changes)
        record_activity(milestone, "reached" if is_reached else "updated", actor=actor, changes=changes)
    return 0
