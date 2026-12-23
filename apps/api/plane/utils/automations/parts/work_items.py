# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Work items: made, changed, commented on, late."""

# Python imports
from datetime import timedelta

# Django imports
from django.db.models import Exists, OuterRef, Q

# Module imports
from plane.db.models import ClientContact, ClientWorkItem, Issue, IssueComment, IssueLabel
from plane.utils.automations.parts.base import (
    About,
    CLOSED_GROUPS,
    Field,
    PRIORITIES,
    Recipe,
    STATE_GROUPS,
    Trigger,
    Word,
    all_of,
    as_text,
    assigned_to,
    assignees,
    client_name,
    for_client,
    has_label,
    in_module,
    issue_client,
    issue_url,
    names,
    on_the_clock,
    own_text,
    work_words,
)
from plane.utils.automations.dates import short_date
from plane.utils.client_portal import person_name
from plane.utils.time_tracking import work_item_label

COMMENTED = ("work_item.commented",)
WATCHED = ("name", "state", "person", "priority", "label", "module", "start_date", "due_date")


def is_late(ctx):
    return Q(target_date__lt=ctx.today) & ~Q(state__group__in=CLOSED_GROUPS)


def is_shared(ctx):
    return Q(
        Exists(ClientWorkItem.objects.filter(issue_id=OuterRef("pk"), is_shared=True, company__deleted_at__isnull=True))
    )


def label_names(issue, ctx):
    rows = IssueLabel.objects.filter(issue=issue, label__deleted_at__isnull=True).order_by("label__name")
    return ", ".join(rows.values_list("label__name", flat=True))


def by_client(ctx):
    """Whether a client wrote the comment. It's about the event, so it's the same for every record."""
    wrote = (
        ctx.actor_id is not None
        and ClientContact.objects.filter(user_id=ctx.actor_id, company__workspace=ctx.workspace).exists()
    )
    return ~Q(pk__in=[]) if wrote else Q(pk__in=[])


def comment_of(issue, ctx):
    """The comment that started the rule. In a test it's the newest one."""
    ids = [change["new"] for change in ctx.changes if change["field"] == "comment" and change["new"]]
    comments = IssueComment.objects.filter(issue=issue).select_related("actor").order_by("-created_at")
    return (comments.filter(pk__in=ids) if ids else comments).first()


def comment_text(issue, ctx):
    comment = comment_of(issue, ctx)
    return comment.comment_stripped if comment else ""


def comment_author(issue, ctx):
    comment = comment_of(issue, ctx)
    return person_name(comment.actor) if comment else ""


def late_by(data, ctx):
    return Q(target_date__lte=ctx.today - timedelta(days=data["days"])) & ~Q(state__group__in=CLOSED_GROUPS)


class WorkItemAbout(About):
    key = "work_item"
    module = "projects"
    can_list = True
    roles = ("assigned", "made_by", "lead", "project_admins", "workspace_admins")
    actions = ("tell", "email_client", "change", "make_work_item", "comment", "ask_update")
    fields = [
        Field("name", "text", "name", show=lambda issue, ctx: issue.name),
        Field("project", "ids", "project_id", of="project", show=lambda issue, ctx: issue.project.name),
        Field(
            "client",
            "ids",
            match=for_client("pk"),
            of="client",
            show=lambda issue, ctx: getattr(issue_client(issue, ctx), "name", ""),
        ),
        Field(
            "person",
            "ids",
            match=assigned_to("pk"),
            of="person",
            can_change=True,
            show=lambda issue, ctx: names(assignees(issue)),
        ),
        Field("made_by", "ids", "created_by_id", of="person", show=lambda issue, ctx: person_name(issue.created_by)),
        Field(
            "state",
            "ids",
            "state_id",
            of="state",
            can_change=True,
            one_project=True,
            show=lambda issue, ctx: issue.state.name if issue.state else "",
        ),
        Field(
            "state_group",
            "choice",
            "state__group",
            choices=STATE_GROUPS,
            can_change=True,
            show=lambda issue, ctx: issue.state.name if issue.state else "",
        ),
        Field(
            "priority",
            "choice",
            "priority",
            choices=PRIORITIES,
            can_change=True,
            show=lambda issue, ctx: as_text(issue.priority),
        ),
        Field(
            "label",
            "ids",
            match=has_label,
            of="label",
            can_change=True,
            one_project=True,
            show=label_names,
        ),
        Field("module", "ids", match=in_module, of="module", can_change=True, one_project=True),
        Field("start_date", "date", "start_date", show=lambda issue, ctx: short_date(issue.start_date)),
        Field("due_date", "date", "target_date", show=lambda issue, ctx: short_date(issue.target_date)),
        Field("completed_at", "date", "completed_at", is_moment=True),
        Field("created_at", "date", "created_at", is_moment=True),
        Field("is_late", "yes_no", match=is_late),
        Field("is_shared", "yes_no", match=is_shared),
        Field("by_client", "yes_no", match=by_client, triggers=COMMENTED),
    ]

    def base(self, slug):
        return Issue.issue_objects.filter(workspace__slug=slug, project__deleted_at__isnull=True).select_related(
            "project__project_lead", "state", "created_by"
        )

    def client(self, issue, ctx):
        return issue_client(issue, ctx)

    def work_item(self, issue):
        return issue

    def name(self, issue):
        return work_item_label(issue)

    def url(self, issue, slug):
        return issue_url(issue, slug)

    def client_url(self, issue, slug):
        item = ClientWorkItem.objects.filter(issue=issue, is_shared=True).first()
        return f"/portal/{slug}/requests/{item.id}/" if item else super().client_url(issue, slug)


WorkItemAbout.words = [
    *work_words(lambda issue: issue, client_name(WorkItemAbout)),
    Word("made_by", lambda issue, ctx: person_name(issue.created_by)),
    Word("comment", comment_text, triggers=COMMENTED),
    Word("author", comment_author, triggers=COMMENTED),
]

work_items = WorkItemAbout()
abouts = [work_items]
triggers = [
    Trigger("work_item.created", "work_item", listens=(("work_item", "created"),)),
    Trigger("work_item.changed", "work_item", listens=(("work_item", "updated"),), watches=WATCHED),
    Trigger("work_item.commented", "work_item", listens=(("work_item", "commented"),)),
    Trigger("work_item.late", "work_item", over=late_by, needs=("days",), from_hour=8),
]
recipes = [
    Recipe(
        "work_late",
        {"key": "work_item.late", "days": 2},
        ({"do": "tell", "people": [{"role": "lead"}], "text": own_text("work_late"), "by_email": False},),
        blanks={"days": (("trigger", "days"),)},
    ),
    Recipe(
        "work_urgent",
        {"key": "work_item.created"},
        ({"do": "tell", "people": [], "text": own_text("work_urgent"), "by_email": False},),
        conditions=all_of(("priority", "is", ["urgent"])),
        blanks={"people": (("actions", 0, "people"),)},
    ),
    Recipe(
        "late_list",
        on_the_clock("week", "work_item", all_of(("is_late", "is", True)), send="list"),
        ({"do": "tell", "people": [], "text": own_text("late_list"), "by_email": True},),
        blanks={"people": (("actions", 0, "people"),), "clock": (("trigger", "clock"),)},
    ),
    Recipe(
        "due_date",
        {"key": "work_item.created"},
        ({"do": "change", "due_date": {"days": 5, "unit": "working", "from": "today"}},),
        conditions=all_of(("due_date", "empty", None)),
        blanks={"days": (("actions", 0, "due_date", "days"),)},
    ),
]
