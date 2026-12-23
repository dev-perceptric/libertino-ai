# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""The dates of a project that matter, the work behind them, and which client sees them."""

# Python imports
from uuid import UUID

# Third party imports
import pytz

# Django imports
from django.db import transaction
from django.db.models import Count, Exists, F, OuterRef, Prefetch, Q
from django.utils import timezone
from rest_framework import serializers

# Module imports
from plane.bgtasks.milestones_task import milestone_moved
from plane.db.models import (
    ClientCompanyProject,
    ClientContact,
    Issue,
    Milestone,
    MilestoneState,
    MilestoneWorkItem,
)
from plane.utils.activity import changes_between, record_activity
from plane.utils.client_portal import PortalError, companies_for_project
from plane.utils.project_templates import TemplatePart

MAX_WORK_ITEMS = 200
WRONG_CLIENT = "This client isn't in this project."
WRONG_WORK_ITEM = "One of these work items isn't in this project."
WRONG_ANSWER = "That didn't come through. Reload the page and try again."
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
    # "Not yet", the answer to whether it's done
    not_done_yet = serializers.BooleanField(required=False, **says(WRONG_ANSWER))
    # Email the client about a new date, with a reason that's kept nowhere else
    tell_client = serializers.BooleanField(required=False, **says(WRONG_ANSWER))
    reason = serializers.CharField(
        max_length=1000, required=False, allow_blank=True, **says("Keep the reason under 1,000 characters.")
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


def joined_emails(company_id):
    """The addresses of everyone at a client who has joined the portal."""
    contacts = ClientContact.objects.filter(company_id=company_id, user__is_active=True)
    return list(contacts.order_by("user__email").values_list("user__email", flat=True).distinct())


def visible_milestones(company_ids):
    """The milestones clients of these companies may see, while the project is still theirs."""
    return Milestone.objects.filter(
        Exists(ClientCompanyProject.objects.filter(company=OuterRef("company"), project=OuterRef("project"))),
        company_id__in=company_ids,
        company__archived_at__isnull=True,
        project__archived_at__isnull=True,
        project__deleted_at__isnull=True,
    )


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
        .only(
            "milestone_id",
            "created_at",
            "issue__name",
            "issue__sequence_id",
            "issue__completed_at",
            "issue__state__group",
            "issue__project__identifier",
        )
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


def asks_done(milestone, links):
    """Whether to ask if a milestone is done: its work is finished, and nobody said "not yet" since."""
    groups = {state_group(link.issue) for link in links}
    if milestone.state != MilestoneState.PLANNED or "completed" not in groups or groups - {"completed", "cancelled"}:
        return False
    answered_at = milestone.not_done_at
    return answered_at is None or any(
        link.created_at > answered_at or (link.issue.completed_at and link.issue.completed_at > answered_at)
        for link in links
    )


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
        # Nobody has to finish cancelled work
        "work": {"done": groups.count("completed"), "total": len(groups) - groups.count("cancelled")},
        "items": [
            {
                "id": str(link.issue_id),
                "key": work_item_key(link.issue),
                "name": link.issue.name,
                "is_done": group == "completed",
            }
            for link, group in zip(links, groups)
        ],
        "asks_done": asks_done(milestone, links),
    }


def milestones_data(project_id, slug):
    return [milestone_data(milestone) for milestone in team_milestones(project_id, slug)]


def portal_milestones_data(company_ids):
    """What clients of these companies see: names and dates per project, and which one is next."""
    milestones = visible_milestones(company_ids).select_related("project", "company")
    projects = {}
    for milestone in milestones.order_by("project__name", "company__name", "project_id", "date", "created_at"):
        projects.setdefault((milestone.project_id, milestone.company_id), []).append(milestone)
    return [
        {
            "project_name": rows[0].project.name,
            "company_name": rows[0].company.name,
            "milestones": portal_line(rows),
        }
        for rows in projects.values()
    ]


def portal_line(milestones):
    """All of one project. A date that has passed isn't next, and isn't called late here either."""
    today = timezone.localdate(timezone=pytz.timezone(milestones[0].project.timezone))
    upcoming = next((row for row in milestones if row.state == MilestoneState.PLANNED and row.date >= today), None)
    return [
        {
            "id": str(milestone.id),
            "name": milestone.name,
            "date": milestone.date,
            "color": milestone.color,
            "is_done": milestone.state == MilestoneState.DONE,
            "is_next": milestone is upcoming,
        }
        for milestone in milestones
    ]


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


def save_milestone(milestone, data, *, actor, source="app"):
    """Save checked input (see ``MilestoneSerializer``). Returns how many people at the client get a message.

    Call it in a transaction, and lock a milestone that exists already.
    """
    is_new = milestone._state.adding
    before = {} if is_new else history_values(milestone)
    old_date, old_state, old_company_id = milestone.date, milestone.state, milestone.company_id
    clients = [client["id"] for client in project_clients(milestone.project_id)]
    if data.get("company_id") and str(data["company_id"]) not in clients:
        raise PortalError(WRONG_CLIENT)
    if is_new and "company_id" not in data and len(clients) == 1:
        milestone.company_id = clients[0]
    for field in ("name", "date", "color", "state", "company_id"):
        if field in data:
            setattr(milestone, field, data[field])
    if str(milestone.company_id) not in clients:
        # Their client left the project. Coming back, they'd read what was only meant for the team
        milestone.company_id = None
    is_reopened = old_state == MilestoneState.DONE and milestone.state == MilestoneState.PLANNED
    if data.get("not_done_yet") or is_reopened:
        milestone.not_done_at = timezone.now()
    milestone.save()
    if "work_item_ids" in data:
        link_work_items(milestone, data["work_item_ids"])
    if is_new:
        record_activity(milestone, "created", actor=actor, source=source)
        return 0
    changes = changes_between(before, history_values(milestone))
    if changes:
        is_reached = any(change.field == "state" and change.new == MilestoneState.DONE for change in changes)
        record_activity(milestone, "reached" if is_reached else "updated", actor=actor, changes=changes, source=source)
    if not data.get("tell_client") or milestone.company_id != old_company_id:
        return 0
    return tell_about_new_date(milestone, old_date, data.get("reason", ""))


def tell_about_new_date(milestone, old_date, reason):
    """Email the client about a new date, if they could see the old one. Returns how many people that is."""
    if (
        milestone.date == old_date
        or milestone.state != MilestoneState.PLANNED
        or not visible_milestones([milestone.company_id]).filter(pk=milestone.pk).exists()
    ):
        return 0
    people = len(joined_emails(milestone.company_id))
    if people:
        details = (
            str(milestone.id),
            str(milestone.company_id),
            old_date.isoformat(),
            milestone.date.isoformat(),
            reason,
        )
        transaction.on_commit(lambda: milestone_moved.delay(*details))
    return people


def move_milestone(milestone, day, *, actor, tell_client=False, reason=""):
    """Give a milestone another date. For other features, such as planning. Returns how many people get a message."""
    with transaction.atomic():
        locked = Milestone.objects.select_for_update().get(pk=milestone.pk)
        return save_milestone(locked, {"date": day, "tell_client": tell_client, "reason": reason}, actor=actor)


class MilestoneTemplatePart(TemplatePart):
    """Milestones in a project template: days from the start, and never which client they were for."""

    key = "milestones"

    def collect(self, project, start):
        return [
            {
                "name": milestone.name,
                "days": (milestone.date - start).days,
                "color": milestone.color,
                "is_shared": milestone.is_shared,
                "work_item_ids": [str(link.issue_id) for link in milestone.links.all()],
            }
            for milestone in team_milestones(project.id, project.workspace.slug)
        ]

    def create(self, project, items, ids, start, actor):
        new_ids = {str(old): str(new) for old, new in ids.items()}
        known = set(
            map(str, Issue.issue_objects.filter(project=project, id__in=new_ids.values()).values_list("id", flat=True))
        )
        for item in items:
            work = [new_ids[old] for old in item["work_item_ids"] if new_ids.get(old) in known]
            data = {
                "name": item["name"],
                "date": self.day(start, item["days"]),
                "color": item["color"],
                "work_item_ids": [UUID(issue_id) for issue_id in work],
                # Shared ones go to the only client of the new project, if there is one
                **({} if item["is_shared"] else {"company_id": None}),
            }
            with transaction.atomic():
                save_milestone(Milestone(project=project), data, actor=actor, source="template")
