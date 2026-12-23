# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Words in a message that fill themselves in, such as ``{name}`` and ``{today+5w}``."""

# Python imports
import re
from datetime import timedelta

# Module imports
from plane.utils.automations.access import sees_money
from plane.utils.automations.dates import MAX_DAYS, add_working_days
from plane.utils.automations.languages import short_date
from plane.utils.automations.parts.base import full_url

WORD = re.compile(r"\{([a-z_]+)(?:([+-]\d{1,3})(w?))?\}")
# Words a step brings along, and whether a client may read them
FROM_STEP = {
    "contact": True,
    "list": False,
    "count": False,
    "new_item": False,
    "new_item_link": False,
}
NEW_ITEM_WORDS = {"new_item", "new_item_link"}


def words_in(text):
    return [match[1] for match in WORD.finditer(text or "")]


def words_for(about, trigger_key=None):
    """The words of a record, without those of another trigger."""
    if about is None:
        return []
    return [word for word in about.words if not word.triggers or trigger_key is None or trigger_key in word.triggers]


def is_for_client(key, about):
    if key in ("link", "today"):
        return True
    if key in FROM_STEP:
        return FROM_STEP[key]
    word = next((word for word in words_for(about) if word.key == key), None)
    return bool(word and word.for_client)


def fill(text, about, record, ctx, *, reader=None, readers=None, asker=None, client=False, extra=None):
    """The text with its words filled in, and the words that were left out.

    One pass: a work item called "{client}" stays a work item called "{client}". Whatever the reader may not
    see is left out. ``client`` says that someone outside the team reads it. ``asker`` reads along in a test.
    Without one reader, ``readers`` holds the ids of everyone on the team who will see it.
    """
    known = {word.key: word for word in words_for(about)}
    extra = extra or {}
    left_out = []
    everyone = {user.id for user in (reader or ctx.owner, asker) if user} | set(readers or ())

    def value(match):
        key, days, working = match[1], int(match[2] or 0), match[3]
        if key == "today":
            if abs(days) > MAX_DAYS:
                return match[0]
            day = add_working_days(ctx.today, days, ctx) if working else ctx.today + timedelta(days=days)
            return short_date(day, ctx.language)
        if match[2] or (key not in known and key not in FROM_STEP and key != "link"):
            return match[0]
        if key == "link" and (record is None or key in extra):
            return extra.get(key, "")
        word = known.get(key)
        # A message about a whole list has no single record to take words from
        is_hidden = (word is not None and record is None) or (client and not is_for_client(key, about))
        if word and word.is_money and not is_hidden:
            is_hidden = reader is None or not all(sees_money(user, ctx.slug) for user in {reader, asker or reader})
        if is_hidden or (word is None and key != "link" and key not in extra):
            if key not in left_out:
                left_out.append(key)
            return ""
        if key == "link":
            return full_url(about.client_url(record, ctx.slug) if client else about.url(record, ctx.slug))
        if word and word.by_reader:
            return word.value(record, ctx, everyone)
        return str(word.value(record, ctx) if word else extra[key])

    return WORD.sub(value, text or ""), left_out
