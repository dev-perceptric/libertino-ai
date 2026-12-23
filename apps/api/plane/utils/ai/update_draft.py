# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""The first version of a project update.

The server counts and names; the model only writes the words around it. It gets names such as
``{done_count}`` and ``{item_2}`` to use, and a sentence with anything else of its own is dropped.
"""

# Python imports
import re
from datetime import datetime, timedelta

# Django imports
from django.utils import formats, timezone, translation

# Module imports
from plane.db.models import Issue, Profile, ProjectHealth, ProjectUpdate
from plane.utils.ai import gate
from plane.utils.ai.history import save_action
from plane.utils.ai.providers import AIError, shape
from plane.utils.ai.sources import CLOSED, UNREAD, UNREAD_OF_ISSUE
from plane.utils.ai.text import links, mask
from plane.utils.ai.writing import LANGUAGES
from plane.utils.client_portal import ClientStatus, client_items, client_status, is_waiting, visible_client_items

NEXT_DAYS = timedelta(days=14)
# How far back "done" goes when there's no earlier update
FIRST_DAYS = timedelta(days=7)
MAX_ITEMS = 15
MAX_TONE = 3
MAX_TEXT = 5000

NAME = re.compile(r"\{(\w+)\}")
# Where Django calls a language something else
DJANGO_LANGUAGES = {"ua": "uk", "ka-ge": "ka", "tr-TR": "tr", "vi-VN": "vi", "zh-CN": "zh-hans", "zh-TW": "zh-hant"}

RULES = (
    "Write the first version of a short project update, for the project lead to check and change. `reader` says who "
    "reads it. Write two to six sentences: what's done, what's late, what waits for the client, and what's next. "
    "Leave out what there's nothing to say about. Never write a number, a date or the name of a work item yourself, "
    "in digits or in words. Use the names in `numbers`, `dates` and `items` in curly brackets, and the server fills "
    "them in: {done_count}, {item_2} for its name, {item_2_date} for its due date if it has one. Sound like "
    "`earlier_updates`. Write in their language, or in `language` if there are none, and give its code in "
    "`language`. `health` is how the project is going. `reasons` says why, for the lead only: one short sentence "
    "each, with the id of the work item it's about in `item`."
)


def _groups_for_team(slug, project, since, today):
    """The same rules as the project overview."""
    waiting = {
        item.issue_id
        for item in client_items().filter(
            workspace__slug=slug, project=project, is_shared=True, has_open_round=True, issue__archived_at__isnull=True
        )
        if client_status(item) == ClientStatus.NEEDS_REVIEW
    }
    issues = Issue.issue_objects.filter(project=project).select_related("state", "project").defer(*UNREAD)
    done = issues.filter(state__group="completed", completed_at__gte=since).order_by("-completed_at")
    opened = issues.exclude(state__group__in=CLOSED).order_by("target_date", "sequence_id")
    return _grouped(
        done,
        [(issue, issue.id in waiting, bool(issue.state and issue.state.group == "started")) for issue in opened],
        today,
    )


def _groups_for_client(project, company, since, today):
    """Only what this client sees in the portal."""
    done, opened = [], []
    items = visible_client_items([company.id]).filter(project=project, issue__archived_at__isnull=True)
    for item in items.defer(*UNREAD_OF_ISSUE).order_by("issue__target_date", "issue__sequence_id"):
        status = client_status(item)
        if status == ClientStatus.DONE:
            if item.issue.completed_at and item.issue.completed_at >= since:
                done.append(item.issue)
        # A request nobody accepted yet isn't planned
        elif status != ClientStatus.CLOSED and not is_waiting(item):
            is_started = status == ClientStatus.IN_PROGRESS
            opened.append((item.issue, status == ClientStatus.NEEDS_REVIEW, is_started))
    return _grouped(done, opened, today)


def _grouped(done, opened, today):
    groups = {"done": list(done), "late": [], "waiting": [], "next": []}
    for issue, is_with_client, is_started in opened:
        due = issue.target_date
        if is_with_client:
            groups["waiting"].append(issue)
        elif due and due < today:
            groups["late"].append(issue)
        elif is_started or (due and due <= today + NEXT_DAYS):
            groups["next"].append(issue)
    return groups


def facts(slug, project, company, today):
    """What there is to say, counted here. For a client, everything comes from what they can see."""
    earlier = list(ProjectUpdate.objects.filter(project=project, company=company).order_by("-created_at")[:MAX_TONE])
    since = earlier[0].created_at if earlier else timezone.now() - FIRST_DAYS
    groups = (
        _groups_for_client(project, company, since, today) if company else _groups_for_team(slug, project, since, today)
    )
    picked = [(group, issue) for group, issues in groups.items() for issue in issues[:MAX_ITEMS]]
    return {
        "numbers": {f"{group}_count": len(issues) for group, issues in groups.items()},
        # The portal doesn't show a project's deadline
        "deadline": None if company else project.target_date,
        "items": {f"item_{number}": row for number, row in enumerate(picked, start=1)},
        "tone": [mask(update.text) for update in earlier],
    }


def draft(settings, user, project, company, today):
    slug = settings.workspace.slug
    found = facts(slug, project, company, today)
    if not found["items"]:
        raise AIError("empty", message="There's nothing to write about yet. Finish or plan some work first.")
    language = Profile.objects.filter(user=user).values_list("language", flat=True).first()
    language = language if language in LANGUAGES else "en"
    deadline = found["deadline"]
    reason = shape(text={"type": "string"}, item={"type": "string"})
    answer = gate.run(
        settings,
        user,
        "updates",
        system=RULES,
        data={
            "reader": f"the client, {company.name}" if company else "the team",
            "today": today.isoformat(),
            "numbers": found["numbers"],
            **({"dates": {"deadline": deadline.isoformat()}} if deadline else {}),
            "items": [
                {
                    "id": key,
                    "name": mask(issue.name),
                    "is": group,
                    "due_date": issue.target_date.isoformat() if issue.target_date else None,
                }
                for key, (group, issue) in found["items"].items()
            ],
            "earlier_updates": found["tone"],
            "language": language,
        },
        schema=shape(
            sentences={"type": "array", "items": {"type": "string"}},
            health={"type": "string", "enum": ProjectHealth.values},
            reasons={"type": "array", "items": reason},
            language={"type": "string", "enum": list(LANGUAGES)},
        ),
        strong=True,
    )
    values = _values(found, answer.get("language") if answer.get("language") in LANGUAGES else language)
    text = _joined(_filled(sentence, values) for sentence in _list(answer, "sentences"))
    if not text or answer.get("health") not in ProjectHealth.values:
        raise AIError("unusable")
    suggestion = {
        "text": text,
        "company_id": str(company.id) if company else None,
        "health": answer["health"],
        "reasons": _reasons(_list(answer, "reasons"), found["items"], values, slug),
    }
    action = save_action(
        settings, user, "updates", "update_draft", suggestion, project_id=project.id, reader_company=company
    )
    return {"id": str(action.id), **suggestion}


def _list(answer, key):
    return answer[key] if isinstance(answer.get(key), list) else []


def _values(found, language):
    """What each name in curly brackets stands for."""

    def written(day):
        # Without a time zone, so it stays the same day
        day = datetime(day.year, day.month, day.day)
        return formats.date_format(day, "j F Y" if language == "en" else "DATE_FORMAT")

    values = {name: str(count) for name, count in found["numbers"].items()}
    with translation.override(DJANGO_LANGUAGES.get(language, language)):
        if found["deadline"]:
            values["deadline"] = written(found["deadline"])
        for key, (_, issue) in found["items"].items():
            values[key] = issue.name
            if issue.target_date:
                values[f"{key}_date"] = written(issue.target_date)
    return values


def _filled(sentence, values):
    """The sentence with its names filled in, or nothing if it holds something of its own."""
    if not isinstance(sentence, str) or not sentence.strip():
        return None
    own_words = NAME.sub("", sentence)
    has_unknown = any(name not in values for name in NAME.findall(sentence))
    if has_unknown or re.search(r"[\d{}]", own_words) or links(own_words):
        return None
    return NAME.sub(lambda match: values[match.group(1)], sentence).strip()


def _joined(sentences):
    text = ""
    for sentence in sentences:
        if sentence and len(text) + len(sentence) < MAX_TEXT:
            text = f"{text} {sentence}".strip()
    return text


def _reasons(rows, items, values, slug):
    reasons = []
    for row in rows:
        if not isinstance(row, dict) or row.get("item") not in items:
            continue
        text = _filled(row.get("text"), values)
        if text:
            issue = items[row["item"]][1]
            key = f"{issue.project.identifier}-{issue.sequence_id}"
            reasons.append({"text": text, "url": f"/{slug}/browse/{key}/", "label": key})
    return reasons
