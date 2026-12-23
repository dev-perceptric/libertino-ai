# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""From notes, or from a client's request, to work items a person can check and add."""

# Python imports
import re
from datetime import date, timedelta
from difflib import SequenceMatcher
from zoneinfo import ZoneInfo

# Django imports
from django.db import transaction
from django.utils import timezone

# Module imports
from plane.app.serializers import IssueCreateSerializer
from plane.db.models import AIAction, ClientWorkItem, Issue, ProjectMember, User
from plane.db.models.intake import IntakeIssueStatus
from plane.utils.ai import gate
from plane.utils.ai.history import add_to_history, save_action
from plane.utils.ai.providers import AIError, shape
from plane.utils.ai.sources import CLOSED, UNREAD, answers_of
from plane.utils.ai.text import digits, find_name, links, mask, paragraphs
from plane.utils.client_portal import companies_for_project, person_name

MAX_NOTES = 30_000
MAX_SUGGESTED = 30
MAX_KNOWN = 300
MAX_NAME = 255
MAX_ITEM_TEXT = 10_000
# How alike two names have to be to point one out
NEARLY_EQUAL = 0.85
# How long finished work is still pointed out. After that it's likely to be done again
RECENTLY = timedelta(days=90)
PAST, FUTURE = timedelta(days=365), timedelta(days=5 * 366)

RULES = (
    "Find the work to do in `notes`, such as notes of a meeting or a request, and make a work item of each piece. "
    "Skip what's done already, small talk and opinions. `name` says what to do, in up to ten words. `text` adds the "
    "details the notes give, or stays empty. `person_words` copies the words of the notes that say who does it, or "
    "stays empty. `date` is the day it's due as YYYY-MM-DD, worked out from `today`, and `date_words` copies the words "
    "of the notes that say so. Without such words both stay empty. If one of `open_work_items` is about the same work, "
    "put its id in `same_as`, or else leave it empty. Write in the language of the notes. If there's nothing to do in "
    "the notes, give an empty list."
)


class AddError(ValueError):
    """Why nothing was added. ``more`` goes along, such as the ``index`` of the work item it's about."""

    status = 409

    def __init__(self, code, message, **more):
        super().__init__(message)
        self.payload = {"error": message, "code": code, **more}


class PersonGone(AddError):
    status = 400


def request_text(item):
    """A client's request in words. Files aren't read."""
    answers = "\n\n".join(f"{row['question']}\n{row['answer']}" for row in answers_of(item.answers))
    return f"{item.issue.name}\n\n{answers}"


def _team(project_id):
    """The people who can get work in this project."""
    return User.objects.filter(
        is_active=True,
        member_project__project_id=project_id,
        member_project__is_active=True,
        member_project__deleted_at__isnull=True,
        member_project__role__gte=15,
    ).distinct()


def suggest(settings, user, project, notes, request_issue_id=None):
    if not any(character.isalnum() for character in notes):
        raise AIError("empty")
    if len(notes) > MAX_NOTES:
        raise AIError("too_long")
    notes = mask(notes)
    today = timezone.now().astimezone(ZoneInfo(settings.workspace.timezone)).date()
    slug = settings.workspace.slug
    open_work = _known(Issue.issue_objects.exclude(state__group__in=CLOSED), project, request_issue_id)
    known = {f"w{number}": issue for number, issue in enumerate(open_work.order_by("-created_at")[:MAX_KNOWN], start=1)}
    text = {"type": "string"}
    row = shape(name=text, text=text, person_words=text, date=text, date_words=text, same_as=text)
    answer = gate.run(
        settings,
        user,
        "work_items",
        system=RULES,
        data={
            "today": today.isoformat(),
            "weekday": f"{today:%A}",
            "notes": notes,
            "open_work_items": [{"id": key, "name": mask(issue.name)} for key, issue in known.items()],
        },
        schema=shape(items={"type": "array", "items": row}),
        strong=True,
    )
    rows = answer.get("items")
    if not isinstance(rows, list):
        raise AIError("unusable")
    team = list(_team(project.id))
    others = _done_or_waiting(project, request_issue_id)
    items = [_checked(row, notes, team, known, others, today, slug) for row in rows if _has_name(row)]
    if rows and not items:
        raise AIError("unusable")
    client = _client_who_sees_new_work(project.id)
    suggestion = {
        "client": {"id": str(client.id), "name": client.name} if client else None,
        "items": items[:MAX_SUGGESTED],
    }
    action = save_action(settings, user, "work_items", "work_items", suggestion, project_id=project.id)
    return {"id": str(action.id), **suggestion}


def _known(issues, project, request_issue_id):
    return issues.filter(project=project).exclude(pk=request_issue_id).select_related("project").defer(*UNREAD)


def _done_or_waiting(project, request_issue_id):
    """What was finished not long ago, and requests nobody accepted yet. Only the server compares these."""
    done = _known(Issue.issue_objects.all(), project, request_issue_id).filter(
        state__group="completed", completed_at__gte=timezone.now() - RECENTLY
    )
    waiting = _known(Issue.objects.all(), project, request_issue_id).filter(
        issue_intake__status__in=(IntakeIssueStatus.PENDING, IntakeIssueStatus.SNOOZED),
        issue_intake__deleted_at__isnull=True,
    )
    return {
        "waiting": list(waiting.order_by("-created_at").distinct()[:MAX_KNOWN]),
        "done": list(done.order_by("-completed_at")[:MAX_KNOWN]),
    }


def _same(row, known, others, slug):
    """Work that's already here and looks like this, and how far it is."""
    is_now = "open"
    found = known.get(row.get("same_as")) or _nearly_equal(row["name"], known.values())
    for state, issues in others.items():
        if found is None:
            is_now, found = state, _nearly_equal(row["name"], issues)
    if found is None:
        return None
    key = f"{found.project.identifier}-{found.sequence_id}"
    url = f"/{slug}/browse/{key}/"
    if is_now == "waiting":
        url = f"/{slug}/projects/{found.project_id}/intake/?currentTab=open&inboxIssueId={found.id}"
    return {"key": key, "name": found.name, "url": url, "is": is_now}


def _client_who_sees_new_work(project_id):
    companies = list(companies_for_project(project_id)[:2])
    return companies[0] if len(companies) == 1 and companies[0].shares_new_work else None


def _has_name(row):
    return isinstance(row, dict) and isinstance(row.get("name"), str) and bool(row["name"].strip())


def _checked(row, notes, team, known, others, today, slug):
    """A suggestion with only what the notes say. The words behind a person or date go along, to compare."""
    row = {key: value.strip() if isinstance(value, str) else "" for key, value in row.items()}
    name = row["name"][:MAX_NAME]
    person = _person(row.get("person_words", ""), notes, team)
    day = _day(row.get("date", ""), row.get("date_words", ""), notes, today)
    return {
        "name": name,
        "text": _only_from(row.get("text", ""), notes)[:MAX_ITEM_TEXT],
        "assignee": {"id": str(person.id), "name": person_name(person)} if person else None,
        "person_words": row["person_words"] if person else "",
        "target_date": day.isoformat() if day else None,
        "date_words": row["date_words"] if day else "",
        "same_as": _same(row, known, others, slug),
    }


def _even(text):
    return " ".join(text.split()).casefold()


def _is_in(words, text):
    return re.search(rf"(?<!\w){re.escape(_even(words))}(?!\w)", _even(text)) is not None


def _person(words, notes, team):
    """The one person on the team these words name, if they're really in the notes."""
    if not words or _even(words) not in _even(notes):
        return None
    full_names = {person: person_name(person) for person in team}
    named = [person for person, name in full_names.items() if name and _is_in(name, words)]
    rest = _even(words)
    for person in named:
        rest = rest.replace(_even(full_names[person]), " ")
    # Someone else, by their first name or the name they go by
    named += [
        person
        for person in team
        if person not in named
        and any(
            len(name) > 1 and _is_in(name, rest) and not _has_other_last_name(person, name, words, notes)
            for name in (person.first_name, person.display_name)
        )
    ]
    return named[0] if len(named) == 1 else None


def _has_other_last_name(person, name, words, notes):
    """Whether the notes go on with a last name that isn't theirs: "Ana Bell" isn't Ana Ruiz.

    The model may have copied "Ana" only, so this looks at the notes, at each place where its words are.
    """
    notes, words = " ".join(notes.split()), " ".join(words.split())
    for place in re.finditer(re.escape(words), notes, re.IGNORECASE):
        found = find_name(name, place.group())
        rest = notes[place.start() + found.end() :] if found else ""
        after = re.match(r" ([^\W\d_][\w'\u2019-]*)", rest)
        if after and after.group(1)[0].isupper():
            last_name, own = _even(after.group(1)), _even(person.last_name)
            is_theirs = last_name in own.split() or own.startswith(last_name)
            if not is_theirs:
                return True
    return False


def _day(day, words, notes, today):
    if not words or _even(words) not in _even(notes):
        return None
    try:
        day = date.fromisoformat(day)
    except ValueError:
        return None
    return day if today - PAST <= day <= today + FUTURE else None


def _only_from(text, notes):
    """The text without sentences that hold a number or link the notes don't have."""
    known_digits, known_links = digits(notes), links(notes)
    return " ".join(
        sentence
        for sentence in re.split(r"(?<=[.!?])\s+|\n+", text)
        if not digits(sentence).keys() - known_digits.keys() and not links(sentence).keys() - known_links.keys()
    ).strip()


def _nearly_equal(name, issues):
    matcher = SequenceMatcher(b=_even(name))
    for issue in issues:
        matcher.set_seq1(_even(issue.name))
        if matcher.quick_ratio() >= NEARLY_EQUAL and matcher.ratio() >= NEARLY_EQUAL:
            return issue
    return None


def add(action, user, items, show_client):
    """Make the work items a person checked: all of them, or none. Returns each with the data it was made from."""
    project = action.project
    with transaction.atomic():
        # A second press waits here, and then sees that the first one did it
        action = AIAction.objects.select_for_update(of=("self",)).get(pk=action.pk)
        if action.accepted_at:
            raise AddError("already_added", "These work items are already in the project.")
        if show_client:
            _check_client(project.id, action.suggestion)
        _check_people(project.id, items)
        made = [_make(project, user, item) for item in items]
        if not show_client:
            # Someone may see all new work of this project. Notes are often internal, so these stay hidden
            ClientWorkItem.objects.filter(issue__in=[issue for issue, _ in made]).update(is_shared=False)
        for issue, _ in made:
            add_to_history(issue, user, "work_item")
        action.accepted_at = timezone.now()
        action.record_type, action.record_id = "project", project.id
        action.save(update_fields=["accepted_at", "record_type", "record_id", "updated_at"])
    return made


def _check_client(project_id, suggestion):
    """The person said yes to showing this to one client. Another one may be in the project by now."""
    client = _client_who_sees_new_work(project_id)
    named = (suggestion or {}).get("client") or {}
    if client and str(client.id) != named.get("id"):
        raise AddError(
            "client_changed",
            "Someone changed which client sees new work in this project. Close this, and look for work items again.",
        )


def _check_people(project_id, items):
    team = set(_team(project_id).values_list("id", flat=True))
    for index, item in enumerate(items):
        person_id = item.get("assignee_id")
        if not person_id or person_id in team:
            continue
        # Only someone who was here before gets named
        was_here = ProjectMember.all_objects.filter(project_id=project_id, member_id=person_id).select_related("member")
        member = was_here.first()
        name = person_name(member.member) if member else "This person"
        message = f"{name} isn't in this project anymore. Pick someone else."
        raise PersonGone("person_gone", message, person=person_name(member.member) if member else "", index=index)


def _make(project, user, item):
    person_id, day = item.get("assignee_id"), item.get("target_date")
    data = {
        "name": item["name"],
        "description_html": paragraphs(item.get("text")) or "<p></p>",
        "assignee_ids": [str(person_id)] if person_id else [],
        "target_date": day.isoformat() if day else None,
    }
    serializer = IssueCreateSerializer(
        data=data,
        # The notes have to say who does it, so the project's default person isn't filled in
        context={"project_id": project.id, "workspace_id": project.workspace_id, "default_assignee_id": None},
    )
    serializer.is_valid(raise_exception=True)
    return serializer.save(created_by=user), data
