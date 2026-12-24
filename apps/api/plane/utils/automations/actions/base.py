# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""What every action shares: what it plans, why it's skipped, and how a change gets into the history.

An action first makes a plan, which only reads. A test shows that plan, and a run carries it out.
"""

# Python imports
import json
import time
from dataclasses import dataclass, field
from typing import Any

# Django imports
from django.core.serializers.json import DjangoJSONEncoder
from django.db import transaction

# Module imports
from plane.bgtasks.issue_activities_task import issue_activity
from plane.utils.automations.parts import money_triggers
from plane.utils.automations.parts.base import full_url, issue_url, open_to_all
from plane.utils.automations.words import NEW_ITEM_WORDS, fill, words_in
from plane.utils.time_tracking import work_item_label


class Skip(Exception):
    """Nothing to do here, and that's fine. ``code`` says why."""

    def __init__(self, code, **params):
        super().__init__(code)
        self.code, self.params = code, params


class Fail(Exception):
    """It should have worked, and didn't."""

    def __init__(self, code, **params):
        super().__init__(code)
        self.code, self.params = code, params


@dataclass
class Plan:
    # Who gets something: people of the team, or contacts of a client
    people: list = field(default_factory=list)
    # [{to, subject, text, left_out}]
    messages: list = field(default_factory=list)
    # [{field, old, new}], written out for people
    changes: list = field(default_factory=list)
    # Parts that won't happen: [{code, params}]
    notes: list = field(default_factory=list)
    # Whatever the action needs to carry it out
    data: dict = field(default_factory=dict)

    def note(self, code, **params):
        self.notes.append({"code": code, "params": params})


@dataclass(frozen=True)
class NewWork:
    """Work a step made, for the words of later steps."""

    label: str
    url: str
    project: Any

    @classmethod
    def of(cls, issue, slug):
        return cls(work_item_label(issue), full_url(issue_url(issue, slug)), issue.project)


@dataclass
class RunCtx:
    """One rule at work on one record."""

    ctx: Any
    automation: Any
    about: Any
    record: Any
    # The saved run. None in a test
    run: Any = None
    # Whoever tries the rule out. They read messages to others, but no amounts they can't see themselves
    asker: Any = None
    # The records of a list, for one message about all of them
    records: list | None = None
    # ``NewWork`` by the number of the step that made it. In a test only its name is known
    made: dict = field(default_factory=dict)
    # What a step kept when it ran before, for a second try
    before: dict = field(default_factory=dict)
    index: int = 0

    @property
    def is_test(self):
        return self.run is None

    @property
    def slug(self):
        return self.ctx.slug

    @property
    def owner(self):
        return self.ctx.owner

    @property
    def is_about_money(self):
        """Whether that it started gives an amount away, whatever a message says."""
        return self.automation.trigger.get("key") in money_triggers()

    def extra_words(self, user_ids):
        """The words earlier steps bring along, when all of these people can open what was made."""
        made = [item for index, item in sorted(self.made.items()) if index < self.index]
        if not made or not open_to_all([made[-1].project.id], user_ids, self.slug):
            return {}
        return {"new_item": made[-1].label, "new_item_link": made[-1].url}

    def fill(self, text, extra=None, *, reader=None, readers=(), client=False, record=True):
        """Fill in the words of a text. ``reader`` is one person, ``readers`` the ids of everyone who'll see it.
        ``record`` says whether the reader may know of the record at all."""
        extra = dict(extra or {})
        if NEW_ITEM_WORDS & set(words_in(text)):
            people = {user.id for user in (reader, self.asker) if user} | set(readers)
            extra |= self.extra_words(people or {self.owner.id})
        return fill(
            text,
            self.about,
            self.record if record else None,
            self.ctx,
            extra=extra,
            asker=self.asker,
            reader=reader,
            readers=readers,
            client=client,
        )

    def refresh(self):
        """Read the record again after a change, so the next steps see it as it is now."""
        self.record = self.about.base(self.slug).filter(pk=self.record.pk).first() or self.record

    def touch(self, record_id, fields):
        """Remember what this run changed, so the event that follows doesn't start the same rule again."""
        if self.is_test:
            return
        self.run.touched = [*self.run.touched, {"id": str(record_id), "fields": list(fields)}]


class Action:
    key = ""
    # Saved together with what the run remembers of it. Emails can't be taken back, so those go without
    in_transaction = True
    # Whether later steps read something else because of it. A test does these too, and takes them back
    changes_record = False

    def plan(self, data, run):
        """What would happen. Reads only. Raises ``Skip`` or ``Fail``."""
        raise NotImplementedError

    def check(self, plan, run):
        """Limits that count at the moment it happens. A test asks here, a run when it takes its turn."""

    def do(self, plan, run):
        """Carry out the plan. Gives back what the step keeps."""
        raise NotImplementedError


def depends_on(actions, index):
    """The step that makes the work item this one writes about, if there is one."""
    texts = " ".join(str(actions[index].get(key) or "") for key in ("text", "subject", "name"))
    if not NEW_ITEM_WORDS & set(words_in(texts)):
        return None
    return next((step for step in range(index - 1, -1, -1) if actions[step]["do"] == "make_work_item"), None)


def new_epoch():
    """A number of its own for each change, so its lines in the history can be found again."""
    return time.time()


def record_change(run, kind, issue, data, before=None, epoch=None):
    """Put a change into the work item's history, as the app does for a person. The history starts other rules."""
    if run.is_test:
        return
    requested = {**data, "_source": "rule", "_depth": run.run.depth + 1}
    arguments = {
        "type": kind,
        "requested_data": json.dumps(requested, cls=DjangoJSONEncoder),
        "current_instance": json.dumps(before, cls=DjangoJSONEncoder) if before is not None else None,
        "issue_id": str(issue.id),
        "actor_id": str(run.owner.id),
        "project_id": str(issue.project_id),
        "epoch": epoch or new_epoch(),
        "notification": True,
        "origin": full_url(""),
    }
    transaction.on_commit(lambda: issue_activity.delay(**arguments))


def tell_webhooks(run, model_name, record_id, data, before=None):
    if run.is_test:
        return
    from plane.bgtasks.webhook_task import model_activity

    arguments = {
        "model_name": model_name,
        "model_id": str(record_id),
        "requested_data": json.loads(json.dumps(data, cls=DjangoJSONEncoder)),
        "current_instance": json.dumps(before, cls=DjangoJSONEncoder) if before is not None else None,
        "actor_id": str(run.owner.id),
        "slug": run.slug,
        "origin": full_url(""),
    }
    transaction.on_commit(lambda: model_activity.delay(**arguments))
