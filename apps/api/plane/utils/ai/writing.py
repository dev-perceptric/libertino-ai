# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Help with writing: shorter, clearer, friendlier, corrected, translated, or an answer to a client."""

# Python imports
import json
from uuid import UUID

# Module imports
from plane.db.models import User
from plane.utils.ai import gate
from plane.utils.ai.history import save_action
from plane.utils.ai.providers import AIError, shape
from plane.utils.ai.sources import client_view
from plane.utils.ai.text import (
    MARK,
    MAX_CHANGES,
    Protected,
    changes,
    digits,
    has_text,
    links,
    mask,
    paragraphs,
    plain,
    protect,
    restore,
)
from plane.utils.client_portal import person_name

MAX_TEXT = 20_000
# Formatting comes on top of the words
MAX_HTML = 3 * MAX_TEXT
# The newest part of a long conversation is what the answer is about
MAX_CONVERSATION = 50

ANSWER_CLIENT = "answer_client"
TRANSLATE = "translate"
REWRITES = {
    "shorter": "Make the text shorter. Keep every point that matters.",
    "clearer": "Make the text easier to understand. Use plain words and short sentences.",
    "friendlier": "Make the text warmer and friendlier. Don't add promises or apologies.",
    "fix": "Correct spelling, grammar and punctuation only. Change nothing else.",
    TRANSLATE: "Translate the text into the language that `language` names. Keep names as they are.",
}
ACTIONS = (*REWRITES, ANSWER_CLIENT)

REWRITE_RULES = (
    "{task} `html` holds the text. Answer in the language it's written in, unless you translate. Keep all names, "
    "numbers, dates and links. Marks such as [[1]] stand for things you can't see, such as a person or a table: "
    "keep each one exactly once, in the place where it belongs. Keep the tags, and don't use others. In `names`, "
    "list the people, companies and products in the text as they were written."
)
ANSWER_RULES = (
    "Write a reply to a client, for the person at the agency to check and send. `points` is what they want to say, "
    "and may be empty. The rest is the work item as the client sees it. If `points` is empty, answer the client's "
    "last message with what's known. If something isn't known, say that you'll check. Never promise a date, a price "
    "or a result that isn't in the JSON. Write in the language of the client's last message. Plain text in `text`, "
    "with an empty line between paragraphs. No subject line and no name at the end."
)

# The languages of the app, as the models know them
LANGUAGES = {
    "bg": "Bulgarian", "cs": "Czech", "de": "German", "en": "English", "es": "Spanish", "fr": "French",
    "id": "Indonesian", "it": "Italian", "ja": "Japanese", "ka-ge": "Georgian", "ko": "Korean", "nl": "Dutch",
    "pl": "Polish", "pt-BR": "Brazilian Portuguese", "ro": "Romanian", "ru": "Russian", "sk": "Slovak",
    "tr-TR": "Turkish", "ua": "Ukrainian", "vi-VN": "Vietnamese", "zh-CN": "Simplified Chinese",
    "zh-TW": "Traditional Chinese",
}  # fmt: skip


def _check_length(protected):
    if len(plain(protected.html)) > MAX_TEXT or len(protected.html) > MAX_HTML:
        raise AIError("too_long")


def rewrite(settings, user, action, html, language, project_id):
    protected = protect(html)
    if not has_text(protected):
        raise AIError("empty")
    _check_length(protected)
    answer = gate.run(
        settings,
        user,
        "writing",
        system=REWRITE_RULES.format(task=REWRITES[action]),
        data={"html": protected.html, **({"language": LANGUAGES[language]} if action == TRANSLATE else {})},
        schema=shape(html={"type": "string"}, names={"type": "array", "items": {"type": "string"}}),
        strong=False,
    )
    new_html = answer.get("html")
    if not isinstance(new_html, str) or not has_text(protect(new_html)):
        raise AIError("unusable")
    restored, lost = restore(new_html, protected)
    names = answer.get("names")
    names = [name for name in names if isinstance(name, str)] if isinstance(names, list) else []
    # Marks hold numbers of their own, which aren't part of the text
    changed = changes(MARK.sub("", plain(protected.html)), MARK.sub("", plain(new_html)), names) + _with_names(lost)
    lost_kinds = {row["kind"] for row in lost}
    return _save(
        settings,
        user,
        action,
        {
            "html": restored,
            "changed": changed[:MAX_CHANGES],
            "kept_as_is": [kind for kind in protected.kept if kind not in lost_kinds],
        },
        project_id=project_id,
    )


def _with_names(lost):
    """What was lost, with the name of a person instead of their id."""
    ids = [row["text"] for row in lost if row["kind"] == "mention"]
    people = {str(user.id): person_name(user) for user in User.objects.filter(pk__in=_uuids(ids))} if ids else {}
    return [{"kind": "name", "text": people.get(row["text"], "")} if row["kind"] == "mention" else row for row in lost]


def _uuids(values):
    found = []
    for value in values:
        try:
            found.append(UUID(value))
        except ValueError:
            continue
    return found


def answer_client(settings, user, item, html):
    """A first reply to a client, from what that client can see and what the person already wrote."""
    protected = protect(html)
    _check_length(protected)
    data = {"points": mask(plain(html)), **client_view(item, settings.workspace.slug)}
    data["conversation"] = data["conversation"][-MAX_CONVERSATION:]
    answer = gate.run(
        settings, user, "writing", system=ANSWER_RULES, data=data, schema=shape(text={"type": "string"}), strong=True
    )
    text = answer.get("text")
    if not isinstance(text, str) or not text.strip():
        raise AIError("unusable")
    known = json.dumps(data, ensure_ascii=False)
    known_digits, known_links = digits(known), links(known)
    changed = [{"kind": "number", "text": number} for number in digits(text) if number not in known_digits]
    changed += [{"kind": "link", "text": link} for link in links(text) if link not in known_links]
    return _save(
        settings,
        user,
        ANSWER_CLIENT,
        {"html": restore(paragraphs(text), Protected())[0], "changed": changed[:MAX_CHANGES], "kept_as_is": []},
        project_id=item.project_id,
        reader_company=item.company,
    )


def _save(settings, user, action, suggestion, **fields):
    row = save_action(settings, user, "writing", action, suggestion, **fields)
    return {"id": str(row.id), **suggestion}
