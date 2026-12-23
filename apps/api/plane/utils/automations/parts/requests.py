# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Requests from clients, and the work they're asked to approve."""

# Python imports
from datetime import timedelta

# Django imports
from django.db.models import Q

# Module imports
from plane.db.models import ClientWorkItem, ReviewRound
from plane.db.models.intake import IntakeIssueStatus
from plane.utils.automations.parts.base import (
    About,
    Field,
    Recipe,
    Trigger,
    Word,
    assigned_to,
    assignees,
    issue_url,
    names,
    own_text,
    work_words,
)
from plane.utils.client_portal import client_items, is_waiting
from plane.utils.time_tracking import work_item_label

WAITING = (IntakeIssueStatus.PENDING, IntakeIssueStatus.SNOOZED)
WORK_ACTIONS = ("tell", "email_client", "change", "make_work_item", "comment", "ask_update")


def answered(field, *values):
    """An event that says a record got one of these answers."""

    def find(event, changes, ctx):
        given = any(change["field"] == field and change["new"] in values for change in changes)
        return (event["record_id"], changes) if given else None

    return find


def finished_request(event, changes, ctx):
    """The request behind a work item that was just finished."""
    if not any(change["field"] == "state_group" and change["new"] == "completed" for change in changes):
        return None
    item = ClientWorkItem.objects.filter(issue_id=event["record_id"], is_request=True).first()
    return (str(item.id), changes) if item else None


def request_waits(data, ctx):
    return Q(intake_status__in=WAITING, created_at__lte=ctx.now - timedelta(days=data["days"]))


def review_waits(data, ctx):
    """The portal shows cancelled work as closed, so nobody waits for an answer there."""
    since = ctx.now - timedelta(days=data["days"])
    is_open = ~Q(client_item__issue__state__group="cancelled")
    return Q(decision="", client_item__is_shared=True, created_at__lte=since) & is_open


class RequestAbout(About):
    key = "request"
    module = "clients"
    can_list = True
    roles = ("assigned", "lead", "project_admins", "workspace_admins")
    actions = WORK_ACTIONS
    fields = [
        Field("name", "text", "issue__name", show=lambda item, ctx: item.issue.name),
        Field("project", "ids", "project_id", of="project", show=lambda item, ctx: item.issue.project.name),
        Field("client", "ids", "company_id", of="client", show=lambda item, ctx: item.company.name),
        Field(
            "person",
            "ids",
            match=assigned_to("issue_id"),
            of="person",
            show=lambda item, ctx: names(assignees(item.issue)),
        ),
        Field("request_type", "text", "request_type_name", show=lambda item, ctx: item.request_type_name),
        Field("created_at", "date", "created_at", is_moment=True),
    ]
    words = work_words(lambda item: item.issue, lambda item, ctx: item.company.name)

    def base(self, slug):
        return (
            client_items()
            .filter(workspace__slug=slug, is_request=True)
            .filter(project__archived_at__isnull=True, issue__archived_at__isnull=True)
            .select_related("issue__project__project_lead", "issue__state", "company", "requested_by", "project")
        )

    def client(self, item, ctx):
        return item.company

    def work_item(self, item):
        return item.issue

    def name(self, item):
        return work_item_label(item.issue)

    def url(self, item, slug):
        # While it waits it's answered on the client's page
        return f"/{slug}/clients/{item.company_id}/" if is_waiting(item) else issue_url(item.issue, slug)

    def client_url(self, item, slug):
        return f"/portal/{slug}/requests/{item.id}/"

    def search(self, rows, text):
        return rows.filter(issue__name__icontains=text)


class ReviewAbout(About):
    key = "review"
    module = "clients"
    can_list = True
    roles = ("assigned", "sent_by", "lead", "project_admins", "workspace_admins")
    actions = WORK_ACTIONS
    fields = [
        Field("name", "text", "client_item__issue__name", show=lambda review, ctx: review.client_item.issue.name),
        Field("project", "ids", "project_id", of="project", show=lambda review, ctx: review.project.name),
        Field(
            "client",
            "ids",
            "client_item__company_id",
            of="client",
            show=lambda review, ctx: review.client_item.company.name,
        ),
        Field(
            "person",
            "ids",
            match=assigned_to("client_item__issue_id"),
            of="person",
            show=lambda review, ctx: names(assignees(review.client_item.issue)),
        ),
        Field("version", "number", "version", show=lambda review, ctx: str(review.version)),
        Field("created_at", "date", "created_at", is_moment=True),
    ]
    words = [
        *work_words(lambda review: review.client_item.issue, lambda review, ctx: review.client_item.company.name),
        Word("version", lambda review, ctx: str(review.version), for_client=True),
    ]

    def base(self, slug):
        return ReviewRound.objects.filter(
            workspace__slug=slug,
            project__deleted_at__isnull=True,
            project__archived_at__isnull=True,
            client_item__deleted_at__isnull=True,
            client_item__company__deleted_at__isnull=True,
            client_item__issue__deleted_at__isnull=True,
            client_item__issue__archived_at__isnull=True,
        ).select_related(
            "client_item__issue__project__project_lead",
            "client_item__issue__state",
            "client_item__company",
            "project",
            "sent_by",
        )

    def client(self, review, ctx):
        return review.client_item.company

    def work_item(self, review):
        return review.client_item.issue

    def name(self, review):
        return work_item_label(review.client_item.issue)

    def url(self, review, slug):
        return issue_url(review.client_item.issue, slug)

    def client_url(self, review, slug):
        return f"/portal/{slug}/requests/{review.client_item_id}/"

    def search(self, rows, text):
        return rows.filter(client_item__issue__name__icontains=text)


abouts = [RequestAbout(), ReviewAbout()]
triggers = [
    Trigger("request.created", "request", listens=(("request", "created"),)),
    Trigger("request.accepted", "request", listens=(("request", "updated"),), find=answered("status", "accepted")),
    Trigger("request.declined", "request", listens=(("request", "updated"),), find=answered("status", "declined")),
    Trigger("request.finished", "request", listens=(("work_item", "updated"),), find=finished_request),
    Trigger("request.waits", "request", over=request_waits, needs=("days",)),
    Trigger("review.sent", "review", listens=(("review", "sent"),)),
    Trigger("review.approved", "review", listens=(("review", "answered"),), find=answered("decision", "approved")),
    Trigger("review.changes", "review", listens=(("review", "answered"),), find=answered("decision", "changes")),
    Trigger("review.waits", "review", over=review_waits, needs=("days",)),
]
recipes = [
    Recipe(
        "review_waits",
        {"key": "review.waits", "days": 3},
        ({"do": "email_client", "subject": own_text("review_waits", "subject"), "text": own_text("review_waits")},),
        blanks={
            "days": (("trigger", "days"),),
            "subject": (("actions", 0, "subject"),),
            "text": (("actions", 0, "text"),),
        },
    ),
    Recipe(
        "request_new",
        {"key": "request.created"},
        (
            {"do": "change", "people": {"how": "add", "who": []}},
            {"do": "tell", "people": [], "text": own_text("request_new"), "by_email": False},
        ),
        blanks={"person": (("actions", 0, "people", "who"), ("actions", 1, "people"))},
    ),
    Recipe(
        "request_finished",
        {"key": "request.finished"},
        (
            {
                "do": "email_client",
                "subject": own_text("request_finished", "subject"),
                "text": own_text("request_finished"),
            },
        ),
        blanks={"subject": (("actions", 0, "subject"),), "text": (("actions", 0, "text"),)},
    ),
    Recipe(
        "review_changes",
        {"key": "review.changes"},
        (
            {"do": "tell", "people": [{"role": "assigned"}], "text": own_text("review_changes"), "by_email": False},
            # The highest one, so work that is urgent already never goes down
            {"do": "change", "priority": "urgent"},
        ),
    ),
    Recipe(
        "review_approved",
        {"key": "review.approved"},
        ({"do": "tell", "people": [], "text": own_text("review_approved"), "by_email": False},),
        blanks={"people": (("actions", 0, "people"),)},
    ),
]
