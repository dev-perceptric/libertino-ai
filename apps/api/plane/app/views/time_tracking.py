# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Time tracking: the timer, the time on a work item and the workspace's time report."""

# Django imports
from django.db import IntegrityError, transaction
from django.db.models import Q, Sum
from django.utils import timezone

# Third party imports
from rest_framework import serializers, status
from rest_framework.response import Response

# Module imports
from plane.app.permissions import ROLE, allow_permission
from plane.app.views.base import BaseAPIView
from plane.db.models import Issue, Project, ProjectMember, TimeEntry, Timer, User
from plane.utils.client_portal import person_name
from plane.utils.modules import NeedsModule
from plane.utils.time_tracking import (
    MAX_MINUTES,
    ProjectClients,
    entries_with_client,
    is_workspace_admin,
    latest_date,
    team_project_ids,
    work_item_client,
    work_item_label,
    worth,
)

TEAM = [ROLE.ADMIN, ROLE.MEMBER]
MAX_PAGE = 1000


class EntrySerializer(serializers.Serializer):
    minutes = serializers.IntegerField(min_value=1, max_value=MAX_MINUTES)
    date = serializers.DateField()
    note = serializers.CharField(max_length=500, allow_blank=True, required=False)
    is_billable = serializers.BooleanField(required=False)

    def validate_date(self, value):
        if value > latest_date():
            raise serializers.ValidationError("Pick today or an earlier day.")
        return value


class ReportSerializer(serializers.Serializer):
    start = serializers.DateField()
    end = serializers.DateField()
    # "none" is the team's own work
    client = serializers.CharField(required=False)
    limit = serializers.IntegerField(min_value=1, max_value=MAX_PAGE, default=50)
    offset = serializers.IntegerField(min_value=0, default=0)

    def validate_client(self, value):
        return None if value == "none" else serializers.UUIDField().to_internal_value(value)


class StartTimerSerializer(serializers.Serializer):
    issue_id = serializers.UUIDField()
    project_id = serializers.UUIDField()
    # Save the timer that is already going, then start this one
    save_current = serializers.BooleanField(default=False)
    # Today for the person, for the time that gets saved
    date = serializers.DateField(required=False)


def editable_entries(user, slug):
    """Entries this person can change: their own, and everyone's where they are an admin."""
    entries = TimeEntry.objects.filter(workspace__slug=slug)
    if is_workspace_admin(user, slug):
        return entries
    admin_of = ProjectMember.objects.filter(
        workspace__slug=slug, member=user, role=ROLE.ADMIN.value, is_active=True
    ).values("project_id")
    return entries.filter(Q(user=user, project_id__in=team_project_ids(user, slug)) | Q(project_id__in=admin_of))


def entry_data(entry, client, can_edit, is_admin):
    is_open = entry.issue is not None and entry.issue.deleted_at is None
    return {
        "id": str(entry.id),
        "issue_id": str(entry.issue_id) if is_open else None,
        "project_id": str(entry.project_id),
        "work_item": work_item_label(entry.issue) if is_open else entry.work_item,
        "client_id": str(client.id) if client else None,
        "user_id": str(entry.user_id),
        "user_name": person_name(entry.user),
        "user_avatar": entry.user.avatar_url,
        "date": entry.date,
        "minutes": entry.minutes,
        "note": entry.note,
        "is_billable": entry.is_billable,
        "can_edit": can_edit,
        # Money is for admins only
        **(
            {"worth": float(worth(entry.minutes, client.hourly_rate)) if client and entry.is_billable else 0}
            if is_admin
            else {}
        ),
    }


def entries_data(entries, clients, user, slug):
    entries = list(entries.select_related("issue__project", "user"))
    editable_ids = set(
        editable_entries(user, slug).filter(id__in=[entry.id for entry in entries]).values_list("id", flat=True)
    )
    is_admin = is_workspace_admin(user, slug)
    return [
        entry_data(
            entry,
            clients.companies.get(clients.client_id(entry.item_client_id, entry.project_id)),
            entry.id in editable_ids,
            is_admin,
        )
        for entry in entries
    ]


def work_item_time(issue, user, slug):
    clients = ProjectClients(slug)
    client = work_item_client(issue, clients)
    entries = entries_with_client(slug).filter(issue=issue)
    return {
        # Without a client there is nobody to bill
        "client_name": client.name if client else None,
        "minutes": entries.aggregate(total=Sum("minutes"))["total"] or 0,
        "entries": entries_data(entries, clients, user, slug),
    }


class WorkItemTimeEndpoint(NeedsModule, BaseAPIView):
    module = "time"

    @allow_permission(TEAM)
    def get(self, request, slug, project_id, issue_id):
        issue = Issue.objects.get(pk=issue_id, project_id=project_id, workspace__slug=slug)
        return Response(work_item_time(issue, request.user, slug))

    @allow_permission(TEAM)
    def post(self, request, slug, project_id, issue_id):
        issue = Issue.objects.select_related("project").get(pk=issue_id, project_id=project_id, workspace__slug=slug)
        serializer = EntrySerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        TimeEntry.objects.create(
            issue=issue,
            project=issue.project,
            work_item=work_item_label(issue),
            user=request.user,
            **serializer.validated_data,
        )
        return Response(work_item_time(issue, request.user, slug), status=status.HTTP_201_CREATED)


class TimeEntryEndpoint(NeedsModule, BaseAPIView):
    module = "time"

    @allow_permission(TEAM, level="WORKSPACE")
    def patch(self, request, slug, entry_id):
        entry = editable_entries(request.user, slug).get(pk=entry_id)
        serializer = EntrySerializer(data=request.data, partial=True)
        serializer.is_valid(raise_exception=True)
        for field, value in serializer.validated_data.items():
            setattr(entry, field, value)
        entry.save()
        return Response(status=status.HTTP_204_NO_CONTENT)

    @allow_permission(TEAM, level="WORKSPACE")
    def delete(self, request, slug, entry_id):
        editable_entries(request.user, slug).get(pk=entry_id).delete()
        return Response(status=status.HTTP_204_NO_CONTENT)


class TimeReportBaseView(NeedsModule, BaseAPIView):
    module = "time"

    def report(self, slug):
        """The asked days, limited to what the caller may see: admins everything, others the projects they work in."""
        serializer = ReportSerializer(data=self.request.query_params)
        serializer.is_valid(raise_exception=True)
        query = serializer.validated_data
        entries = entries_with_client(slug).filter(date__gte=query["start"], date__lte=query["end"])
        is_admin = is_workspace_admin(self.request.user, slug)
        projects = None if is_admin else team_project_ids(self.request.user, slug)
        if projects is not None:
            entries = entries.filter(project_id__in=projects)
        return query, entries, projects


class TimeReportEndpoint(TimeReportBaseView):
    @allow_permission(TEAM, level="WORKSPACE")
    def get(self, request, slug):
        """Totals per client, person and project. The page adds them up the way someone wants to see them."""
        _, entries, projects = self.report(slug)
        is_admin = projects is None
        clients = ProjectClients(slug)
        totals = {}
        rows = (
            entries.order_by()
            .values("item_client_id", "project_id", "user_id")
            .annotate(total=Sum("minutes"), billable=Sum("minutes", filter=Q(is_billable=True)))
        )
        for row in rows:
            client_id = clients.client_id(row["item_client_id"], row["project_id"])
            total = totals.setdefault((client_id, row["project_id"], row["user_id"]), [0, 0])
            total[0] += row["total"]
            total[1] += (row["billable"] or 0) if client_id else 0

        people = User.objects.filter(id__in={user_id for _, _, user_id in totals})
        names = Project.objects.filter(id__in={project_id for _, project_id, _ in totals}).values_list("id", "name")
        return Response(
            {
                "rows": [
                    {
                        "client_id": str(client_id) if client_id else None,
                        "project_id": str(project_id),
                        "user_id": str(user_id),
                        "minutes": minutes,
                        "billable_minutes": billable,
                        # Money is for admins only
                        **(
                            {
                                "worth": float(
                                    worth(billable, clients.companies[client_id].hourly_rate if client_id else 0)
                                )
                            }
                            if is_admin
                            else {}
                        ),
                    }
                    for (client_id, project_id, user_id), (minutes, billable) in totals.items()
                ],
                "clients": [
                    {
                        "id": str(client.id),
                        "name": client.name,
                        # Someone who sees only part of a client's work would read this wrong
                        "monthly_hours": client.monthly_hours
                        if is_admin or clients.projects_of[client.id] <= projects
                        else None,
                    }
                    for client in clients.companies.values()
                ],
                "people": [
                    {"id": str(user.id), "name": person_name(user), "avatar_url": user.avatar_url} for user in people
                ],
                "projects": [{"id": str(project_id), "name": name} for project_id, name in names],
            }
        )


class TimeEntriesEndpoint(TimeReportBaseView):
    @allow_permission(TEAM, level="WORKSPACE")
    def get(self, request, slug):
        query, entries, _ = self.report(slug)
        clients = ProjectClients(slug)
        if "client" in query:
            entries = clients.filter(entries, query["client"])
        page = entries.order_by("-date", "-created_at", "id")[query["offset"] : query["offset"] + query["limit"]]
        return Response({"total": entries.count(), "entries": entries_data(page, clients, request.user, slug)})


def timer_data(timer):
    client = work_item_client(timer.issue, ProjectClients(timer.issue.workspace.slug))
    return {
        "issue_id": str(timer.issue_id),
        "project_id": str(timer.project_id),
        "key": f"{timer.project.identifier}-{timer.issue.sequence_id}",
        "name": timer.issue.name,
        "client_name": client.name if client else None,
        "seconds": timer.total_seconds,
        "is_running": timer.running_since is not None,
        "started_at": timer.created_at,
    }


def save_timer(timer, **entry):
    TimeEntry.objects.create(
        issue=timer.issue,
        project=timer.project,
        work_item=work_item_label(timer.issue),
        user=timer.user,
        **entry,
    )
    timer.delete()


class TimerEndpoint(NeedsModule, BaseAPIView):
    """The caller's own timer."""

    module = "time"

    def timers(self, slug):
        return Timer.objects.filter(
            workspace__slug=slug,
            user=self.request.user,
            issue__deleted_at__isnull=True,
            project__deleted_at__isnull=True,
        ).select_related("issue__workspace", "issue__project", "project", "user")

    @allow_permission(TEAM, level="WORKSPACE")
    def get(self, request, slug):
        timer = self.timers(slug).first()
        return Response({"timer": timer_data(timer) if timer else None})

    @allow_permission(TEAM, level="WORKSPACE")
    def post(self, request, slug):
        serializer = StartTimerSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        data = serializer.validated_data
        issue = Issue.objects.get(
            pk=data["issue_id"],
            project_id__in=team_project_ids(request.user, slug) & {data["project_id"]},
            workspace__slug=slug,
        )
        try:
            with transaction.atomic():
                current = self.timers(slug).select_for_update(of=("self",)).first()
                if current and current.issue_id == issue.id:
                    return Response({"timer": timer_data(current)})
                if current and not data["save_current"]:
                    return Response(
                        {"error": "You already have a timer going.", "timer": timer_data(current)},
                        status=status.HTTP_409_CONFLICT,
                    )
                if current:
                    minutes = max(1, round(current.total_seconds / 60))
                    if minutes > MAX_MINUTES:
                        return Response(
                            {"error": "Your timer ran for more than a day. Stop it first, so you can fix the hours."},
                            status=status.HTTP_400_BAD_REQUEST,
                        )
                    save_timer(current, minutes=minutes, date=data.get("date") or timezone.now().date())
                # A timer can be left behind by a deleted work item
                Timer.objects.filter(workspace__slug=slug, user=request.user).delete()
                timer = Timer.objects.create(
                    issue=issue, project=issue.project, user=request.user, running_since=timezone.now()
                )
        except IntegrityError:
            # Started twice at the same moment
            timer = self.timers(slug).get()
        return Response({"timer": timer_data(timer)}, status=status.HTTP_201_CREATED)

    @allow_permission(TEAM, level="WORKSPACE")
    def patch(self, request, slug):
        """Pause or resume."""
        with transaction.atomic():
            timer = self.timers(slug).select_for_update(of=("self",)).get()
            if request.data.get("is_running"):
                timer.running_since = timer.running_since or timezone.now()
            else:
                timer.seconds, timer.running_since = timer.total_seconds, None
            timer.save()
        return Response({"timer": timer_data(timer)})

    @allow_permission(TEAM, level="WORKSPACE")
    def delete(self, request, slug):
        """Stop without saving."""
        Timer.objects.filter(workspace__slug=slug, user=request.user).delete()
        return Response(status=status.HTTP_204_NO_CONTENT)


class StopTimerEndpoint(TimerEndpoint):
    http_method_names = ["post", "options"]

    @allow_permission(TEAM, level="WORKSPACE")
    def post(self, request, slug):
        """Stop and save the time, with any changes the person made to it."""
        serializer = EntrySerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        with transaction.atomic():
            timer = self.timers(slug).select_for_update(of=("self",)).get()
            save_timer(timer, **serializer.validated_data)
        return Response(status=status.HTTP_204_NO_CONTENT)
