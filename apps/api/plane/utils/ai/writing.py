# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Help with writing: shorter, clearer, friendlier, corrected, translated, or an answer to a client."""

# Python imports
import json

# Module imports
from plane.db.models import ClientContact, Project, User
from plane.utils.ai import gate
from plane.utils.ai.history import save_action
from plane.utils.ai.number_words import number_words
from plane.utils.ai.providers import AIError, shape
from plane.utils.ai.sources import client_view, names_of
from plane.utils.ai.text import (
    MARK,
    MAX_CHANGES,
    Protected,
    changes,
    digits,
    find_name,
    has_text,
    links,
    mask,
    names_in,
    paragraphs,
    plain,
    protect,
    restore,
)
from plane.utils.client_portal import companies_for_project, person_name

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
    "or a result that isn't in the JSON. Write in the language of the client's last message, and give its code "
    "in `language`. Plain text in `text`, with an empty line between paragraphs. No subject line and no name at the "
    "end."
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
        raise AIError("only_kept" if protected.parts else "empty")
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
    before, after = (MARK.sub("", plain(text)) for text in (protected.html, new_html))
    names += [*names_in(before), *_known_names(settings.workspace, project_id, before)]
    changed = changes(before, after, names) + _with_names(lost, names_of([html], settings.workspace))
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


def _known_names(workspace, project_id, text):
    """People, clients and the project itself, if the text names them. The model may have missed one.

    A proposal has no project. Nothing of its deal is read for this either.
    """
    if project_id is None:
        return []
    companies = companies_for_project(project_id)
    contacts = ClientContact.objects.filter(company__in=companies).select_related("user")
    team = User.objects.filter(member_project__project_id=project_id, member_project__deleted_at__isnull=True)
    people = {*team, *(contact.user for contact in contacts if contact.user)}
    whole = [*(company.name for company in companies), *(person_name(person) for person in people)]
    whole += [project.name for project in Project.objects.filter(pk=project_id, workspace=workspace)]
    # "Will" is a name and "will" isn't, so part of a name has to look exactly like it
    parts = {part for person in people for part in (person.first_name, person.last_name) if len(part) > 1}
    return whole + [part for part in parts if find_name(part, text, 0)]


def _with_names(lost, people):
    """What was lost, with the name of a person instead of their id."""
    rows = [{"kind": "name", "text": people.get(row["text"], "")} if row["kind"] == "mention" else row for row in lost]
    return [{**row, "is_new": False} for row in rows]


def answer_client(settings, user, item, html):
    """A first reply to a client, from what that client can see and what the person already wrote."""
    protected = protect(html)
    _check_length(protected)
    data = {"points": mask(plain(html)), **client_view(item, settings.workspace.slug)}
    data["conversation"] = data["conversation"][-MAX_CONVERSATION:]
    answer = gate.run(
        settings,
        user,
        "writing",
        system=ANSWER_RULES,
        data=data,
        schema=shape(text={"type": "string"}, language={"type": "string", "enum": list(LANGUAGES)}),
        strong=True,
    )
    text = answer.get("text")
    if not isinstance(text, str) or not text.strip():
        raise AIError("unusable")
    known = json.dumps(data, ensure_ascii=False)
    known_digits, known_links = digits(known), links(known)
    language = answer.get("language")
    numbers = [number for number in digits(text) if number not in known_digits]
    numbers += sorted(number_words(text, language) - number_words(known, language))
    changed = [{"kind": "number", "text": number, "is_new": True} for number in numbers]
    changed += [{"kind": "link", "text": link, "is_new": True} for link in links(text) if link not in known_links]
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
