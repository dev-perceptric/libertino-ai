# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""What's collected for a question: only what the person, or the client who'll read the answer, can open."""

# Python imports
from collections import defaultdict
from dataclasses import dataclass
from datetime import datetime

# Django imports
from django.db.models import Exists, F, OuterRef, Q

# Module imports
from plane.app.permissions import visible_comment_q
from plane.db.models import (
    ClientWorkItem,
    Issue,
    IssueActivity,
    IssueAssignee,
    IssueComment,
    Project,
    ProjectUpdate,
    ReviewRound,
    User,
)
from plane.utils.ai.gate import open_project_ids
from plane.utils.ai.text import mask, mentioned_ids, plain
from plane.utils.client_portal import REVIEW_COMMENT_SOURCE, item_detail_data, person_name
from plane.utils.time_tracking import ProjectClients

# Rows of one kind, such as comments. More than this never fits in one question
MAX_ROWS = 1000
MAX_OPEN = 200
MAX_SOURCE = 50_000
MAX_CHARACTERS = 120_000
# What's open today comes on top of what happened, and can't push it out
MAX_CHARACTERS_OPEN = 30_000
CLOSED = ("completed", "cancelled")

# Long texts of a work item that no question needs
UNREAD = ("description_json", "description_html", "description_stripped", "description_binary")
UNREAD_OF_ISSUE = tuple(f"issue__{name}" for name in UNREAD)

# Changes worth telling, and how they're called
FIELDS = {"state": "state", "assignees": "person", "target_date": "due date", "name": "name"}


def words(html, names=None):
    """Text someone wrote, as plain words without bank details."""
    return mask(plain(html, names))


def answers_of(answers):
    """What a client filled in on a request. Files aren't read."""
    return [
        {"question": mask(answer["label"]), "answer": mask(str(answer["value"]))}
        for answer in answers
        if answer["type"] != "file" and answer["value"]
    ]


def client_view(item, slug):
    """A work item as its client sees it in the portal, in words."""
    data = item_detail_data(item, slug)
    return {
        "work_item": mask(data["name"]),
        "status": data["status"],
        "due_date": data["due_date"].isoformat() if data["due_date"] else None,
        "answers": answers_of(data["answers"]),
        "reviews": [
            {
                "version": review["version"],
                "note": mask(review["note"]),
                "decision": review["decision"] or "waiting for the client",
                "client_said": mask(review["comment"]),
            }
            for review in data["rounds"]
        ],
        "conversation": [
            {
                "from": "team" if comment["is_team"] else "client",
                "name": comment["author"],
                "text": words(comment["html"]),
            }
            for comment in data["comments"]
        ],
    }


@dataclass(frozen=True)
class Source:
    """One thing that happened, or that's open today, and where to read it."""

    label: str
    url: str
    at: datetime
    text: str
    is_news: bool = True


def work_item_sources(user, issue, since, today):
    issues = Issue.objects.filter(pk=issue.pk)
    nothing = Project.objects.none(), ProjectUpdate.objects.none()
    return _collect(user, issue.workspace, issues, issues, *nothing, since, today)


def project_sources(user, project, since, today):
    updates = ProjectUpdate.objects.filter(project=project)
    projects = Project.objects.filter(pk=project.pk)
    return _collect_from(user, project.workspace, Q(project=project), projects, updates, since, today)


def client_sources(user, company, since, today, settings):
    """A client's work, in the projects this person can open and that aren't left out."""
    slug = settings.workspace.slug
    clients = ProjectClients(slug)
    project_ids = clients.projects_of[company.id] & open_project_ids(user, slug, settings)
    # In a project with more clients, only what was given to this one is theirs
    own_ids = {project_id for project_id in project_ids if clients.only_client.get(project_id) == company.id}
    # Work given to a client stays theirs when the project isn't anymore, and when they're deleted
    given = ClientWorkItem.all_objects.filter(issue_id=OuterRef("pk"))
    is_given = Exists(given.filter(company=company, deleted_at__isnull=True))
    is_someone_elses = Exists(given.exclude(company=company)) & ~is_given
    updates = ProjectUpdate.objects.filter(
        Q(company=company) | Q(company__isnull=True, project_id__in=own_ids), project_id__in=project_ids
    )
    scope = Q(~Q(is_someone_elses), project_id__in=own_ids) | Q(is_given, project_id__in=project_ids)
    projects = Project.objects.filter(pk__in=project_ids, archived_at__isnull=True)
    return _collect_from(user, settings.workspace, scope, projects, updates, since, today)


def _collect_from(user, workspace, scope, projects, updates, since, today):
    # New requests wait in Intake, and the team reads those too
    issues = Issue.objects.filter(scope, is_draft=False, archived_at__isnull=True, project__archived_at__isnull=True)
    open_issues = Issue.issue_objects.filter(scope).exclude(state__group__in=CLOSED)
    return _collect(user, workspace, issues, open_issues, projects, updates, since, today)


def _collect(user, workspace, issues, open_issues, projects, updates, since, today):
    """What happened since then and what's open now, and whether something had to stay out."""
    slug = workspace.slug
    groups = [
        _comments(user, workspace, issues, since),
        _changes(slug, issues, since),
        _reviews(slug, issues, since),
        _requests(slug, issues, since),
        _updates(slug, updates, since),
    ]
    rows = [row for group in groups for row in group]
    news = sorted((row for row in rows if row.is_news), key=lambda row: row.at, reverse=True)
    waiting = [row for row in rows if not row.is_news]
    if not (news or waiting or open_issues.exclude(state__group__in=CLOSED).exists()):
        return [], False
    open_now = _deadlines(slug, projects, today) + waiting + _open_work(slug, open_issues, today)
    is_cut = any(len(group) >= MAX_ROWS for group in groups) or any(len(row.text) >= MAX_SOURCE for row in rows)
    kept_open = _fitting(open_now, MAX_CHARACTERS_OPEN)
    kept_news = _fitting(news, MAX_CHARACTERS - sum(len(row.text) for row in kept_open))
    is_cut = is_cut or len(kept_open) < len(open_now) or len(kept_news) < len(news) or len(open_now) >= MAX_OPEN
    return kept_news + kept_open, is_cut


def _fitting(rows, characters):
    kept = []
    for row in rows:
        characters -= len(row.text)
        if characters < 0:
            break
        kept.append(row)
    return kept


def _source(slug, issue, at, text, *, anchor="", is_news=True):
    key = f"{issue.project.identifier}-{issue.sequence_id}"
    text = f"{key} {mask(issue.name)}: {text}"[:MAX_SOURCE]
    return Source(label=key, url=f"/{slug}/browse/{key}/{anchor}", at=at, text=text, is_news=is_news)


def names_of(html_texts, workspace):
    """Who's mentioned in these texts. An id of someone from another workspace names nobody."""
    mentioned = {row for html in html_texts for row in mentioned_ids(html)}
    people = User.objects.filter(pk__in=mentioned, member_workspace__workspace=workspace).distinct()
    return {str(person.id): person_name(person) for person in people} if mentioned else {}


def _comments(user, workspace, issues, since):
    slug = workspace.slug
    comments = list(
        IssueComment.objects.filter(visible_comment_q(user.id), issue__in=issues, created_at__gte=since)
        # A review decision is told by the review itself
        .exclude(external_source=REVIEW_COMMENT_SOURCE)
        .select_related("actor", "issue__project")
        .defer(*UNREAD_OF_ISSUE)
        .order_by("-created_at")[:MAX_ROWS]
    )
    names = names_of((comment.comment_html for comment in comments), workspace)
    rows = []
    for comment in comments:
        text = f"{person_name(comment.actor)} wrote: {words(comment.comment_html, names)}"
        rows.append(_source(slug, comment.issue, comment.created_at, text, anchor=f"#comment-{comment.id}"))
    return rows


def _changes(slug, issues, since):
    changes = (
        IssueActivity.objects.filter(
            Q(field__in=FIELDS) | Q(field__isnull=True, verb="created"), issue__in=issues, created_at__gte=since
        )
        .select_related("actor", "issue__project")
        .defer(*UNREAD_OF_ISSUE)
        .order_by("-created_at")[:MAX_ROWS]
    )
    rows = []
    for change in changes:
        who = person_name(change.actor)
        if change.field:
            old, new = mask(change.old_value or "") or "nothing", mask(change.new_value or "") or "nothing"
            text = f"{who} changed the {FIELDS[change.field]} from {old} to {new}."
        else:
            text = f"{who} added this work item."
        rows.append(_source(slug, change.issue, change.created_at, text))
    return rows


def _reviews(slug, issues, since):
    reviews = (
        ReviewRound.objects.filter(
            Q(created_at__gte=since) | Q(decided_at__gte=since) | Q(decision=""), client_item__issue__in=issues
        )
        .select_related("client_item__company", "client_item__issue__project", "sent_by", "decided_by")
        .defer(*(f"client_item__{name}" for name in UNREAD_OF_ISSUE))
        .order_by("-created_at")[:MAX_ROWS]
    )
    rows = []
    for review in reviews:
        issue, client = review.client_item.issue, review.client_item.company.name
        sent = f"{person_name(review.sent_by)} sent version {review.version} to {client} for review."
        sent += f" Note: {mask(review.note)}" if review.note else ""
        if not review.decision:
            sent += f" {client} hasn't answered yet."
        if review.created_at >= since or not review.decision:
            rows.append(_source(slug, issue, review.created_at, sent, is_news=review.created_at >= since))
        if review.decided_at and review.decided_at >= since:
            decided = "approved" if review.decision == "approved" else "asked for changes to"
            text = f"{person_name(review.decided_by)} from {client} {decided} version {review.version}."
            text += f" They wrote: {mask(review.comment)}" if review.comment else ""
            rows.append(_source(slug, issue, review.decided_at, text))
    return rows


def _requests(slug, issues, since):
    items = (
        ClientWorkItem.objects.filter(is_request=True, issue__in=issues, created_at__gte=since)
        .select_related("company", "requested_by", "issue__project")
        .defer(*UNREAD_OF_ISSUE)
        .order_by("-created_at")[:MAX_ROWS]
    )
    rows = []
    for item in items:
        answers = " ".join(f"{row['question']} {row['answer']}" for row in answers_of(item.answers))
        text = f"{person_name(item.requested_by)} from {item.company.name} sent this request. {answers}"
        rows.append(_source(slug, item.issue, item.created_at, text))
    return rows


def _updates(slug, updates, since):
    rows = []
    for update in updates.filter(created_at__gte=since).select_related("author", "company", "project")[:MAX_ROWS]:
        reader = update.company.name if update.company else "the team"
        text = (
            f"{person_name(update.author)} posted an update for {reader} on {update.project.name}. "
            f"The project is {update.get_health_display().lower()}. {mask(update.text)}"
        )
        url = f"/{slug}/projects/{update.project_id}/overview/"
        rows.append(Source(label=update.project.name, url=url, at=update.created_at, text=text[:MAX_SOURCE]))
    return rows


def _deadlines(slug, projects, today):
    rows = []
    for project in projects.filter(target_date__isnull=False).order_by("target_date", "id")[:MAX_OPEN]:
        late = ", so it is late" if project.target_date < today else ""
        text = f"The deadline of the project {mask(project.name)} is {project.target_date.isoformat()}{late}."
        url = f"/{slug}/projects/{project.id}/overview/"
        rows.append(Source(label=project.name, url=url, at=project.updated_at, text=text, is_news=False))
    return rows


def _open_work(slug, issues, today):
    """Work as it is today, the oldest due date first."""
    issues = list(
        issues.select_related("project", "state")
        .defer(*UNREAD)
        .order_by(F("target_date").asc(nulls_last=True), "id")[:MAX_OPEN]
    )
    people = defaultdict(list)
    for row in IssueAssignee.objects.filter(issue__in=issues).select_related("assignee"):
        people[row.issue_id].append(person_name(row.assignee))
    rows = []
    for issue in issues:
        text = f"The state today is {issue.state.name if issue.state else 'not set'}."
        is_open = not issue.state or issue.state.group not in CLOSED
        if issue.target_date:
            is_late = is_open and issue.target_date < today
            text += f" It's due on {issue.target_date.isoformat()}{', so it is late' if is_late else ''}."
        else:
            text += " It has no due date."
        text += f" {', '.join(people[issue.id])} works on it." if people[issue.id] else " Nobody is assigned."
        rows.append(_source(slug, issue, issue.updated_at, text, is_news=False))
    return rows
