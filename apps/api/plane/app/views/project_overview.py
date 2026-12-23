# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""The overview of a project: how it's going, what needs attention, and the updates people post."""

# Python imports
from collections import Counter
from datetime import timedelta

# Django imports
from django.db import transaction
from django.db.models import Sum
from django.utils import timezone

# Third party imports
from rest_framework import serializers, status
from rest_framework.response import Response

# Module imports
from plane.app.permissions import ROLE, allow_permission
from plane.app.views.base import BaseAPIView
from plane.app.views.budget.base import attention_order, budget_data
from plane.app.views.portal.team import REMINDER_PAUSE
from plane.db.models import BudgetState, Issue, Project, ProjectHealth, ProjectMember, ProjectUpdate, StateGroup
from plane.utils.ai.history import PROJECT_UPDATE, accepted
from plane.utils.activity import changes_between, record_activity
from plane.utils.budget import budget_sums
from plane.utils.client_portal import (
    ClientStatus,
    approvers,
    client_items,
    client_status,
    companies_for_project,
    person_name,
)
from plane.utils.modules import modules_on
from plane.utils.money import Money
from plane.utils.time_tracking import ProjectClients, entries_with_client, is_workspace_admin, team_project_ids

TEAM = [ROLE.ADMIN, ROLE.MEMBER]
MAX_ATTENTION = 8
MAX_UPDATES = 50
# Close enough to name the weekday
DUE_SOON = timedelta(days=6)


class UpdateSerializer(serializers.Serializer):
    health = serializers.ChoiceField(choices=ProjectHealth.choices)
    text = serializers.CharField(max_length=5000)
    # The client who can read it. Empty: only the team
    company_id = serializers.UUIDField(allow_null=True, required=False)

    def validate_company_id(self, value):
        if value and value not in self.context["company_ids"]:
            raise serializers.ValidationError("Pick a client of this project.")
        return value


class DaySerializer(serializers.Serializer):
    """The reader's own today. The server's can be a day off."""

    today = serializers.DateField()


def is_project_admin(user, slug, project_id):
    return (
        is_workspace_admin(user, slug)
        or ProjectMember.objects.filter(
            member=user, project_id=project_id, role=ROLE.ADMIN.value, is_active=True
        ).exists()
    )


def updates_data(project_id, company_ids, user, is_admin):
    updates = ProjectUpdate.objects.filter(project_id=project_id).select_related("author")[:MAX_UPDATES]
    with_ai = set(accepted(PROJECT_UPDATE, [update.id for update in updates]).values_list("record_id", flat=True))
    return [
        {
            "id": str(update.id),
            "health": update.health,
            "text": update.text,
            # A client who left the project can't read it anymore
            "company_id": str(update.company_id) if update.company_id in company_ids else None,
            "author": person_name(update.author),
            "author_avatar": update.author.avatar_url if update.author else None,
            "created_at": update.created_at,
            "can_edit": is_admin or update.author_id == user.id,
            "written_with_ai": update.id in with_ai,
        }
        for update in updates
    ]


def total_minutes(entries):
    return entries.aggregate(total=Sum("minutes"))["total"] or 0


def work_data(issue, kind, **extra):
    return {
        "issue_id": str(issue.id),
        "key": f"{issue.project.identifier}-{issue.sequence_id}",
        "name": issue.name,
        "kind": kind,
        "due_date": issue.target_date,
        "sent_at": None,
        "round_id": None,
        "can_remind": False,
        "is_reminded": False,
        **extra,
    }


class ProjectOverviewEndpoint(BaseAPIView):
    @allow_permission(TEAM)
    def get(self, request, slug, project_id):
        serializer = DaySerializer(data=request.query_params)
        serializer.is_valid(raise_exception=True)
        today = serializer.validated_data["today"]
        Project.objects.get(pk=project_id, workspace__slug=slug)
        companies = list(companies_for_project(project_id))
        modules = modules_on(slug)
        waiting = self.waiting(slug, project_id, can_remind="clients" in modules)
        waiting_ids = {row["issue_id"] for row in waiting}
        attention = waiting + self.due(slug, project_id, today, waiting_ids)
        return Response(
            {
                "counts": self.counts(slug, project_id, waiting_ids),
                "clients": [{"id": str(company.id), "name": company.name} for company in companies]
                if "clients" in modules
                else [],
                "waiting": {"count": len(waiting), "since": waiting[0]["sent_at"] if waiting else None},
                "attention": attention[:MAX_ATTENTION],
                "attention_count": len(attention),
                "time": self.time(slug, project_id, today) if "time" in modules else None,
                "budgets": self.budgets(slug, project_id, today) if "budgets" in modules else [],
                "updates": updates_data(
                    project_id,
                    {company.id for company in companies},
                    request.user,
                    is_project_admin(request.user, slug, project_id),
                ),
            }
        )

    @staticmethod
    def waiting(slug, project_id, can_remind=True):
        """Work the client still has to look at, the longest wait first."""
        items = [
            item
            for item in client_items().filter(
                workspace__slug=slug,
                project_id=project_id,
                is_shared=True,
                has_open_round=True,
                issue__archived_at__isnull=True,
            )
            if client_status(item) == ClientStatus.NEEDS_REVIEW
        ]
        # A reminder needs someone who can answer
        with_approver = set(approvers(*{item.company_id for item in items}).values_list("company_id", flat=True))
        rows = []
        for item in items:
            review = next(row for row in item.rounds.all() if not row.decision)
            pause_start = timezone.now() - REMINDER_PAUSE
            is_reminded = bool(review.reminded_at and review.reminded_at > pause_start)
            rows.append(
                work_data(
                    item.issue,
                    "waiting",
                    sent_at=review.created_at,
                    round_id=str(review.id),
                    can_remind=can_remind
                    and item.company_id in with_approver
                    and not is_reminded
                    and review.created_at <= pause_start,
                    is_reminded=is_reminded,
                )
            )
        return sorted(rows, key=lambda row: row["sent_at"])

    @staticmethod
    def due(slug, project_id, today, waiting_ids):
        """Open work that is late or due soon, the oldest deadline first."""
        issues = (
            Issue.issue_objects.filter(workspace__slug=slug, project_id=project_id, target_date__lte=today + DUE_SOON)
            .exclude(state__group__in=["completed", "cancelled"])
            .exclude(id__in=waiting_ids)
            .select_related("project")
            .order_by("target_date", "sequence_id")
        )
        return [work_data(issue, "late" if issue.target_date < today else "due") for issue in issues]

    @staticmethod
    def counts(slug, project_id, waiting_ids):
        groups = Counter()
        # Not ``issue_objects``: that leaves out everything in a closed project
        issues = Issue.objects.filter(
            workspace__slug=slug, project_id=project_id, archived_at__isnull=True, is_draft=False
        ).exclude(state__group=StateGroup.TRIAGE.value)
        rows = issues.values_list("id", "state__group")
        for issue_id, group in rows:
            groups["waiting" if str(issue_id) in waiting_ids else group] += 1
        return {
            "todo": groups["backlog"] + groups["unstarted"] + groups[None],
            "started": groups["started"],
            "waiting": groups["waiting"],
            "done": groups["completed"],
        }

    def budgets(self, slug, project_id, today):
        """What's left on the active budgets of this project, the same numbers as on the budget page."""
        money = Money(self.request.user, slug)
        budgets = list(
            money.budgets()
            .filter(project_id=project_id, state=BudgetState.ACTIVE)
            .select_related("workspace", "client__workspace", "project", "owner")
        )
        sums = budget_sums(budgets, today)
        rows = [budget_data(budget, sums[budget.id], money.sees(budget)) for budget in budgets]
        return sorted(rows, key=attention_order)

    def time(self, slug, project_id, today):
        """This month's hours, next to what the client pays for when it's the project's only one."""
        month = entries_with_client(slug).filter(date__gte=today.replace(day=1), date__lte=today)
        clients = ProjectClients(slug)
        client = clients.companies.get(clients.only_client.get(project_id))
        user = self.request.user
        # Someone who sees only part of a client's work would read this wrong
        sees_all = client and (
            is_workspace_admin(user, slug) or clients.projects_of[client.id] <= team_project_ids(user, slug)
        )
        return {
            "minutes": total_minutes(month.filter(project_id=project_id)),
            "client": {
                "minutes": total_minutes(clients.filter(month, client.id)),
                "monthly_hours": client.monthly_hours,
            }
            if sees_all and client.monthly_hours
            else None,
        }


def update_values(update):
    """An update as its history shows it."""
    company = update.company
    return {
        "health": update.health,
        "text": update.text,
        "client": {"id": company.id, "name": company.name} if company else None,
    }


class ProjectUpdatesBaseView(BaseAPIView):
    def save(self, project_id, update, data, partial=False):
        company_ids = {company.id for company in companies_for_project(project_id)}
        serializer = UpdateSerializer(data=data, partial=partial, context={"company_ids": company_ids})
        serializer.is_valid(raise_exception=True)
        is_new = update._state.adding
        before = update_values(update)
        for field, value in serializer.validated_data.items():
            setattr(update, field, value)
        with transaction.atomic():
            update.save()
            changes = [] if is_new else changes_between(before, update_values(update))
            record_activity(update, "created" if is_new else "updated", actor=self.request.user, changes=changes)

    def get_update(self, slug, project_id, update_id):
        updates = ProjectUpdate.objects.filter(project_id=project_id, workspace__slug=slug)
        if not is_project_admin(self.request.user, slug, project_id):
            updates = updates.filter(author=self.request.user)
        return updates.get(pk=update_id)


class ProjectUpdatesEndpoint(ProjectUpdatesBaseView):
    @allow_permission(TEAM)
    def post(self, request, slug, project_id):
        project = Project.objects.get(pk=project_id, workspace__slug=slug)
        update = ProjectUpdate(project=project, author=request.user)
        self.save(project_id, update, request.data)
        return Response({"id": str(update.id)}, status=status.HTTP_201_CREATED)


class ProjectUpdateEndpoint(ProjectUpdatesBaseView):
    @allow_permission(TEAM)
    def patch(self, request, slug, project_id, update_id):
        self.save(project_id, self.get_update(slug, project_id, update_id), request.data, partial=True)
        return Response(status=status.HTTP_204_NO_CONTENT)

    @allow_permission(TEAM)
    def delete(self, request, slug, project_id, update_id):
        update = self.get_update(slug, project_id, update_id)
        with transaction.atomic():
            record_activity(update, "deleted", actor=request.user)
            update.delete()
        return Response(status=status.HTTP_204_NO_CONTENT)
