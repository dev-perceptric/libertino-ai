# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Catch me up on a work item, a project or a client. Every sentence shows where it comes from."""

# Python imports
from datetime import timedelta
from zoneinfo import ZoneInfo

# Django imports
from django.utils import timezone

# Module imports
from plane.db.models import AIAction, UserRecentVisit
from plane.utils.ai import gate
from plane.utils.ai.history import save_action
from plane.utils.ai.providers import AIError, shape
from plane.utils.ai.sources import client_sources, project_sources, work_item_sources
from plane.utils.ai.text import digits, links

WORK_ITEM, PROJECT, CLIENT = RECORD_TYPES = ("work_item", "project", "client")
LAST_VISIT = "last_visit"
PERIODS = (LAST_VISIT, "7", "30", "90")
# For someone who was never here before
FIRST_TIME = "30"
VISITS = {WORK_ITEM: "issue", PROJECT: "project"}

SECTIONS = ("happened", "decided", "open", "waiting", "deadline")
MAX_SENTENCES = 10

RULES = (
    "Tell a colleague who was away what they need to know. `sources` holds what happened since `since`, newest "
    "first, and what's open today. Give each section up to five short sentences, the most important first: "
    "`happened` is what was done, `decided` is what someone decided and who, `open` is what's still to do or to "
    "answer, `waiting` is who waits for whom, and `deadline` is what the sources say about due dates. Leave a "
    "section empty if the sources don't say anything about it. Each sentence stands on its own, and lists the ids "
    "of the sources it comes from. Don't count or calculate, and don't write ids or keys in the text. Write in the "
    "language most of the sources are written in."
)


def last_visit(user, workspace, record_type, record_id):
    """When this person last looked, or last asked. Visits to a client aren't stored."""
    if record_type in VISITS:
        visit = UserRecentVisit.objects.filter(
            workspace=workspace, user=user, entity_name=VISITS[record_type], entity_identifier=record_id
        ).first()
        if visit and visit.previous_visited_at:
            return visit.previous_visited_at
    asked = AIAction.objects.filter(
        workspace=workspace, person=user, kind="summary", record_type=record_type, record_id=record_id
    )
    return asked.order_by("-created_at").values_list("created_at", flat=True).first()


def summarize(settings, user, record_type, record, period):
    workspace = settings.workspace
    now = timezone.now()
    since = last_visit(user, workspace, record_type, record.id) if period == LAST_VISIT else None
    if since is None:
        period = FIRST_TIME if period == LAST_VISIT else period
        since = now - timedelta(days=int(period))
    clock = ZoneInfo(workspace.timezone)
    today = now.astimezone(clock).date()
    if record_type == CLIENT:
        sources, is_partial = client_sources(user, record, since, today, settings)
    elif record_type == PROJECT:
        sources, is_partial = project_sources(user, record, since, today)
    else:
        sources, is_partial = work_item_sources(user, record, since, today)
    suggestion = {
        "since": since.isoformat(),
        "since_is": period,
        "is_partial": is_partial,
        "sections": {section: [] for section in SECTIONS},
        "sources": {},
    }
    if sources:
        suggestion |= _ask(settings, user, sources, since, today, clock)
    project_id = {WORK_ITEM: getattr(record, "project_id", None), PROJECT: record.id, CLIENT: None}[record_type]
    action = save_action(
        settings,
        user,
        "summary",
        "summary",
        suggestion,
        project_id=project_id,
        record_type=record_type,
        record_id=record.id,
    )
    return {"id": str(action.id), **suggestion}


def _ask(settings, user, sources, since, today, clock):
    by_id = {f"s{number}": source for number, source in enumerate(sources, start=1)}
    rows = [
        {"id": key, "date": source.at.astimezone(clock).date().isoformat(), "text": source.text}
        for key, source in by_id.items()
    ]
    sentence = shape(text={"type": "string"}, sources={"type": "array", "items": {"type": "string"}})
    answer = gate.run(
        settings,
        user,
        "summary",
        system=RULES,
        data={"today": today.isoformat(), "since": since.astimezone(clock).date().isoformat(), "sources": rows},
        schema=shape(**{section: {"type": "array", "items": sentence} for section in SECTIONS}),
        strong=True,
    )
    texts = {row["id"]: f"{row['date']} {row['text']}" for row in rows}
    sections = {section: _proven(answer.get(section), texts) for section in SECTIONS}
    # "Nothing happened" would be wrong here: something did, and none of the answer can be trusted
    if not any(sections.values()):
        raise AIError("unusable")
    used = {key for section in sections.values() for row in section for key in row["sources"]}
    return {
        "sections": sections,
        "sources": {key: {"label": by_id[key].label, "url": by_id[key].url} for key in by_id if key in used},
    }


def _proven(sentences, texts):
    """The sentences that name a source we sent, and hold no number or link that's in none of theirs."""
    proven = []
    for row in sentences if isinstance(sentences, list) else []:
        if not isinstance(row, dict) or not isinstance(row.get("text"), str) or not row["text"].strip():
            continue
        named = row.get("sources")
        keys = [key for key in named if isinstance(key, str) and key in texts] if isinstance(named, list) else []
        source = "\n".join(texts[key] for key in keys)
        has_new = digits(row["text"]).keys() - digits(source).keys() or links(row["text"]).keys() - links(source).keys()
        if keys and not has_new:
            proven.append({"text": row["text"].strip(), "sources": list(dict.fromkeys(keys))})
    return proven[:MAX_SENTENCES]
