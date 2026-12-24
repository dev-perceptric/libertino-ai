# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""What a rule says: checked before it's saved, and looked over again before it runs.

A rule is kept as JSON::

    trigger     {key, days, percent, margin, field, include_bulk, clock: {every, weekday, day, time},
                 each: {about, conditions, as: each | list}}
    conditions  {join: all | any, items: [{field, op, value} or another group]}
    actions     [{do: tell | email_client | change | make_work_item | comment | ask_update | finish_budget, ...}]

It can be saved while parts of it are still empty. It can't be turned on then.
"""

# Python imports
from dataclasses import dataclass
from datetime import date, time
from uuid import UUID

# Django imports
from django.utils import timezone

# Module imports
from plane.db.models import ClientCompanyProject, DealStage, Label, Module, Project, ProjectMember, State
from plane.utils.automations.access import Editor, owner_problems, sees_money, who_sees_money
from plane.utils.automations.conditions import is_group, leaves, ops_for
from plane.utils.automations.dates import MAX_DAYS
from plane.utils.automations.errors import ContentError, RuleError
from plane.utils.automations.matches import MAX_RECORDS, matching
from plane.utils.automations.parts import CLOCK, Offer, money_triggers
from plane.utils.automations.parts.base import PRIORITIES, STATE_GROUPS, Ctx, on_projects, on_team
from plane.utils.automations.people import MAX_PEOPLE, ROLES, ROLES_WITHOUT_RECORD
from plane.utils.automations.words import NEW_ITEM_WORDS, is_for_client, words_for, words_in
from plane.utils.client_portal import person_name
from plane.utils.clients import clients_for
from plane.utils.deals import title_of
from plane.utils.money import Money
from plane.utils.time_tracking import team_project_ids

MAX_NAME = 120
MAX_SUBJECT = 150
MAX_TEXT = 2000
MAX_WORK_ITEM_NAME = 255
MAX_ACTIONS = 10
MAX_CONDITIONS = 20
MAX_VALUES = 50
FIRST_MATCHES = 5
ACTIONS = ("tell", "email_client", "change", "make_work_item", "comment", "ask_update", "finish_budget")
# The numbers a trigger can ask for, and what they can be
TRIGGER_NUMBERS = {"days": (1, MAX_DAYS), "percent": (1, 1000), "margin": (-100, 100)}
# What a clock can do on its own, without going through a list
CLOCK_ACTIONS = ("tell", "make_work_item")
CONTENT_FIELDS = ("name", "is_everywhere", "project_ids", "trigger", "conditions", "actions")


def content_of(automation):
    return {field: getattr(automation, field) for field in CONTENT_FIELDS}


def is_list(trigger):
    """Whether the rule sends one message about a whole list."""
    return trigger.get("key") == CLOCK and (trigger.get("each") or {}).get("as") == "list"


def actions_for(trigger, about, offer):
    if is_list(trigger):
        return ("tell",)
    if about is None:
        return CLOCK_ACTIONS
    known = offer.triggers.get(trigger.get("key"))
    return tuple(key for key in offer.actions(about) if known is None or key not in known.leaves_out)


def roles_for(trigger, about):
    return ROLES_WITHOUT_RECORD if about is None or is_list(trigger) else about.roles


def fields_for(trigger, about):
    """``{key: Field}``, without those only another trigger can use."""
    if about is None:
        return {}
    key = trigger.get("key")
    return {field.key: field for field in about.fields if not field.triggers or key in field.triggers}


# ----- Checking what someone sends -----


class Cleaner:
    """Keeps what a rule may say, and refuses the rest.

    Parts that were saved before pass as they are, so a rule can be fixed step by step after something it uses
    is gone. ``missing_parts`` names what's wrong with those.
    """

    def __init__(self, user, workspace, before=None):
        self.user, self.workspace, self.slug = user, workspace, workspace.slug
        self.before = content_of(before) if before else {}
        self.offer = Offer(self.slug)
        self.part, self.index = "", None

    def refuse(self, message):
        raise ContentError(message, self.part, self.index)

    def at(self, part, index=None):
        self.part, self.index = part, index

    # Values

    def text(self, value, limit):
        if value is None:
            return ""
        if not isinstance(value, str):
            self.refuse("This has to be text.")
        value = value.replace("\x00", "").strip()
        if len(value) > limit:
            self.refuse(f"Keep it under {limit} characters.")
        return value

    def yes_no(self, value):
        if not isinstance(value, bool):
            self.refuse("Pick yes or no.")
        return value

    def number(self, value, first, last):
        if isinstance(value, bool) or not isinstance(value, int) or not first <= value <= last:
            self.refuse(f"Pick a number from {first} to {last}.")
        return value

    def one_of(self, value, choices):
        if not isinstance(value, str) or value not in choices:
            self.refuse("That's not one of the choices. Pick another one.")
        return value

    def an_id(self, value):
        try:
            return str(UUID(value))
        except (AttributeError, TypeError, ValueError):
            self.refuse("We can't find what you picked. Pick it again.")

    def many(self, value, limit=MAX_VALUES):
        if value is None:
            return []
        if not isinstance(value, list):
            self.refuse("This has to be a list.")
        if len(value) > limit:
            self.refuse(f"Pick {limit} at most.")
        return value

    def ids(self, value):
        return list(dict.fromkeys(self.an_id(item) for item in self.many(value)))

    def record(self, value):
        """A part with named fields."""
        if not isinstance(value, dict):
            self.refuse("We can't read this part. Remove it and add it again.")
        return value

    # The rule

    def clean(self, data):
        self.at("name")
        name = self.text(data.get("name"), MAX_NAME)
        if not name:
            self.refuse("Give your rule a name.")
        where = self.where(data)
        self.at("when")
        trigger = data.get("trigger") or {}
        if trigger != self.before.get("trigger"):
            trigger = self.trigger(trigger)
        self.about = self.offer.about(trigger)
        self.at("if")
        conditions = self.conditions(data.get("conditions"), trigger, self.about, self.before.get("conditions"))
        self.at("then")
        actions = self.many(data.get("actions"), MAX_ACTIONS)
        kept = self.before.get("actions", ())
        actions = [
            action if action in kept else self.action(index, action, trigger) for index, action in enumerate(actions)
        ]
        content = {"name": name, **where, "trigger": trigger, "conditions": conditions, "actions": actions}
        self.check_ids(content)
        if uses_money(content, self.offer) and not sees_money(self.user, self.slug):
            self.at("when")
            self.refuse("This rule looks at amounts you can't see. Ask an admin for access to them.")
        finishing = next((index for index, action in enumerate(actions) if action["do"] == "finish_budget"), None)
        if finishing is not None and not Money(self.user, self.slug).sees_some:
            self.at("then", finishing)
            self.refuse("You can't finish budgets. Ask an admin for access to them.")
        return content

    def where(self, data):
        self.at("where")
        is_everywhere = self.yes_no(data.get("is_everywhere", False))
        project_ids = [] if is_everywhere else self.ids(data.get("project_ids"))
        where = {"is_everywhere": is_everywhere, "project_ids": project_ids}
        if any(self.before.get(field) != value for field, value in where.items()):
            Editor(self.user, self.slug).check_where(is_everywhere, project_ids)
        return where

    def trigger(self, data):
        key = self.record(data).get("key")
        if not key:
            return {}
        if key == CLOCK:
            cleaned = {"key": key, "clock": self.clock(data.get("clock"))}
            if data.get("each"):
                cleaned["each"] = self.each(data["each"])
            return cleaned
        trigger = self.offer.triggers.get(key) if isinstance(key, str) else None
        if trigger is None:
            self.refuse("We can't start a rule that way. Pick when it starts again.")
        cleaned = {"key": key}
        for name, limits in TRIGGER_NUMBERS.items():
            if name in trigger.needs:
                number = data.get(name)
                cleaned[name] = None if number is None else self.number(number, *limits)
        if trigger.listens:
            cleaned["include_bulk"] = self.yes_no(data.get("include_bulk", False))
        if trigger.watches and data.get("field"):
            cleaned["field"] = self.one_of(data["field"], trigger.watches)
        return cleaned

    def clock(self, data):
        if not data:
            return None
        self.record(data)
        at = data.get("time")
        try:
            if len(at) != 5:
                raise ValueError
            time.fromisoformat(at)
        except (TypeError, ValueError):
            self.refuse("Pick a time, such as 09:00.")
        return {
            "every": self.one_of(data.get("every"), ("day", "week", "month")),
            "weekday": self.number(data.get("weekday", 0), 0, 6),
            "day": self.number(data.get("day", 1), 1, 31),
            "time": at,
        }

    def each(self, data):
        """The list a rule on the clock goes through."""
        lists = [about.key for about in self.offer.abouts.values() if about.can_list]
        key = self.one_of(self.record(data).get("about"), lists)
        before = (self.before.get("trigger", {}).get("each") or {}).get("conditions")
        return {
            "about": key,
            "conditions": self.conditions(
                data.get("conditions"), {"key": CLOCK}, self.offer.abouts[key], before, part="when"
            ),
            "as": self.one_of(data.get("as", "each"), ("each", "list")),
        }

    def conditions(self, data, trigger, about, before, part="if"):
        empty = {"join": "all", "items": []}
        if not data:
            return empty
        join = self.one_of(self.record(data).get("join", "all"), ("all", "any"))
        items = self.many(data.get("items"), MAX_CONDITIONS)
        fields = fields_for(trigger, about)
        kept = (before or {}).get("items", ())
        cleaned = []
        for index, item in enumerate(items):
            self.at(part, None if part == "when" else index)
            cleaned.append(item if item in kept else self.condition(item, fields))
        self.at(part)
        if sum(1 for _ in leaves({"items": cleaned})) > MAX_CONDITIONS:
            self.refuse(f"Use {MAX_CONDITIONS} conditions at most.")
        return {"join": join, "items": cleaned}

    def condition(self, item, fields, is_inner=False):
        if is_group(self.record(item)):
            if is_inner:
                self.refuse("You can put one group inside another, and no deeper.")
            return {
                "join": self.one_of(item.get("join", "all"), ("all", "any")),
                "items": [self.condition(inner, fields, is_inner=True) for inner in self.many(item["items"])],
            }
        key, op = item.get("field") or "", item.get("op") or ""
        if not key:
            return {"field": "", "op": "", "value": None}
        field = fields.get(key) if isinstance(key, str) else None
        if field is None:
            self.refuse("This kind of rule can't look at that. Pick something else.")
        if not op:
            return {"field": key, "op": "", "value": None}
        op = self.one_of(op, ops_for(field))
        value = None if op in ("empty", "not_empty") else self.value(field, op, item.get("value"))
        return {"field": key, "op": op, "value": value}

    def value(self, field, op, value):
        if value is None:
            return None
        if field.kind == "ids":
            return self.ids(value)
        if field.kind == "choice":
            return [self.one_of(item, field.choices) for item in self.many(value)]
        if field.kind == "text":
            return self.text(value, MAX_WORK_ITEM_NAME)
        if field.kind == "yes_no":
            return self.yes_no(value)
        if field.kind == "number":
            if isinstance(value, bool) or not isinstance(value, (int, float)) or abs(value) > 10**9:
                self.refuse("This has to be a number.")
            return value
        if isinstance(value, dict):
            return {"days": self.number(value.get("days"), -MAX_DAYS, MAX_DAYS)}
        try:
            return date.fromisoformat(value).isoformat()
        except (TypeError, ValueError):
            self.refuse("Pick a date.")

    # Actions

    def action(self, index, data, trigger):
        self.at("then", index)
        # Until it's clear when the rule starts, every action is possible
        has_trigger = bool(trigger.get("key"))
        offered = actions_for(trigger, self.about, self.offer) if has_trigger else ACTIONS
        self.roles = roles_for(trigger, self.about) if has_trigger else tuple(ROLES)
        do = self.one_of(self.record(data).get("do"), ACTIONS)
        if do not in offered:
            self.refuse("This kind of rule can't do that. Pick something else.")
        return {"do": do, **getattr(self, f"do_{do}")(data)}

    def people(self, value):
        cleaned = []
        for person in self.many(value, MAX_PEOPLE):
            if self.record(person).get("role"):
                cleaned.append({"role": self.one_of(person["role"], self.roles)})
            else:
                cleaned.append({"user": self.an_id(person.get("user"))})
        return cleaned

    def day(self, value):
        """A day that is some days from another one."""
        if not value:
            return None
        self.record(value)
        return {
            "days": self.number(value.get("days"), -MAX_DAYS, MAX_DAYS),
            "unit": self.one_of(value.get("unit", "calendar"), ("working", "calendar")),
            "from": self.one_of(value.get("from", "today"), ("today", "due_date")),
        }

    def do_tell(self, data):
        return {
            "people": self.people(data.get("people")),
            "text": self.text(data.get("text"), MAX_TEXT),
            "by_email": self.yes_no(data.get("by_email", False)),
        }

    def do_email_client(self, data):
        return {
            "subject": self.text(data.get("subject"), MAX_SUBJECT),
            "text": self.text(data.get("text"), MAX_TEXT),
        }

    def do_change(self, data):
        cleaned = {}
        if data.get("state"):
            wanted = self.record(data["state"])
            cleaned["state"] = (
                {"id": self.an_id(wanted["id"])}
                if wanted.get("id")
                else {"group": self.one_of(wanted.get("group"), STATE_GROUPS)}
            )
        for field, key, read in (("people", "who", self.people), ("labels", "ids", self.ids)):
            if data.get(field):
                how = self.one_of(self.record(data[field]).get("how", "add"), ("add", "set"))
                if values := read(data[field].get(key)):
                    cleaned[field] = {"how": how, key: values}
        for field in ("due_date", "start_date"):
            if data.get(field):
                cleaned[field] = self.day(data[field])
        if data.get("priority"):
            cleaned["priority"] = self.one_of(data["priority"], PRIORITIES)
        if data.get("module"):
            cleaned["module"] = self.an_id(data["module"])
        return cleaned

    def do_make_work_item(self, data):
        project = data.get("project")
        if project:
            is_same = self.record(project).get("same") is True
            project = {"same": True} if is_same else {"id": self.an_id(project.get("id"))}
        return {
            "project": project or None,
            "name": self.text(data.get("name"), MAX_WORK_ITEM_NAME),
            "text": self.text(data.get("text"), MAX_TEXT),
            "people": self.people(data.get("people")),
            "due_date": self.day(data.get("due_date")),
            "priority": self.one_of(data.get("priority") or "none", PRIORITIES),
            "labels": self.ids(data.get("labels")),
        }

    def do_comment(self, data):
        return {
            "text": self.text(data.get("text"), MAX_TEXT),
            "for_client": self.yes_no(data.get("for_client", False)),
        }

    def do_ask_update(self, data):
        return {}

    def do_finish_budget(self, data):
        return {}

    def check_ids(self, content):
        """Whatever is new has to be something this person can open themselves."""
        known = {(look.kind, look.id) for look in _walk(self.before, self.offer)} if self.before else set()
        looks = [look for look in _walk(content, self.offer) if look.id and (look.kind, look.id) not in known]
        found = find_things(looks, self.user, self.workspace)
        for look in looks:
            if (look.kind, look.id) not in found:
                self.at(look.part, look.index)
                self.refuse("We can't find what you picked. Pick it again.")


def clean_content(data, user, workspace, before=None):
    """What a rule will say, or a ``ContentError``. ``before`` is the saved rule."""
    return Cleaner(user, workspace, before).clean(data)


def draft_content(data, user, workspace):
    """A rule that isn't there yet, for a question the builder asks along the way."""
    where = {"is_everywhere": data.get("is_everywhere") or False, "project_ids": data.get("project_ids")}
    return clean_content(
        {"name": "Draft", **where, **{key: data.get(key) for key in ("trigger", "actions")}}, user, workspace
    )


# ----- Looking a rule over -----


@dataclass(frozen=True)
class Look:
    """One thing a rule needs: a part that's still empty, or something it refers to by id."""

    part: str
    index: int | None
    code: str
    id: str = ""
    kind: str = ""
    # The project it has to belong to: "" when the rule isn't for one project, None when any will do
    project_id: str | None = None
    path: tuple = ()


def _walk(content, offer):
    """Everything a rule still misses and everything it refers to, in the order it reads."""
    trigger, about = content["trigger"], offer.about(content["trigger"])
    one_project = "" if content["is_everywhere"] or len(content["project_ids"]) != 1 else content["project_ids"][0]
    if not content["is_everywhere"]:
        if not content["project_ids"]:
            yield Look("where", None, "where")
        for project_id in content["project_ids"]:
            yield Look("where", None, "project", project_id, "project")
    yield from _walk_trigger(trigger, about, offer, one_project)
    yield from _walk_conditions(content["conditions"], fields_for(trigger, about), "if", one_project)
    if not content["actions"]:
        yield Look("then", None, "action")
    for index, action in enumerate(content["actions"]):
        for_client = action.get("for_client") and "clients" not in offer.modules
        if for_client or action["do"] not in actions_for(trigger, about, offer):
            yield Look("then", index, "action")
        else:
            yield from _walk_action(index, action, trigger, about, one_project)


def _walk_trigger(trigger, about, offer, one_project):
    key = trigger.get("key")
    if key != CLOCK:
        if key not in offer.triggers:
            yield Look("when", None, "trigger")
        else:
            for name in TRIGGER_NUMBERS:
                # Zero is a margin too
                if name in offer.triggers[key].needs and trigger.get(name) is None:
                    yield Look("when", None, name)
        return
    if not trigger.get("clock"):
        yield Look("when", None, "clock")
    if each := trigger.get("each"):
        conditions = each.get("conditions") or {}
        if about is None:
            yield Look("when", None, "trigger")
        elif not any(leaves(conditions)):
            yield Look("when", None, "list_filter")
        else:
            yield from _walk_conditions(conditions, fields_for(trigger, about), "when", one_project)


def _walk_conditions(group, fields, part, one_project):
    for path, item in leaves(group or {}):
        place = {"part": part, "index": path[0] if part == "if" else None, "path": tuple(path)}
        field = fields.get(item.get("field"))
        if field is None or (item.get("op") and item["op"] not in ops_for(field)):
            yield Look(code="field", **place)
        elif not item.get("op") or (item["op"] not in ("empty", "not_empty") and item.get("value") in (None, "", [])):
            yield Look(code="value", **place)
        elif field.kind == "ids" and item["op"] not in ("empty", "not_empty"):
            project_id = one_project if field.one_project else None
            for value in item["value"]:
                yield Look(code=field.of, id=value, kind=field.of, project_id=project_id, **place)


def _walk_people(index, people, trigger, about):
    for person in people:
        if "user" in person:
            yield Look("then", index, "person", person["user"], "person")
        elif person["role"] not in roles_for(trigger, about):
            yield Look("then", index, "person")


def _walk_action(index, action, trigger, about, one_project):
    do = action["do"]
    if do == "tell" and not action.get("people"):
        yield Look("then", index, "person")
    if do == "change":
        yield from _walk_change(index, action, trigger, about, one_project)
    if do == "make_work_item":
        project = action.get("project") or {}
        project_id = project.get("id")
        if project_id:
            yield Look("then", index, "project", project_id, "project")
        elif not project or about is None:
            yield Look("then", index, "project")
        for label in action.get("labels") or ():
            yield Look("then", index, "label", label, "label", project_id or one_project)
        if not action.get("name"):
            yield Look("then", index, "text")
    if do in ("tell", "make_work_item"):
        yield from _walk_people(index, action.get("people") or (), trigger, about)
    if do == "email_client" and not action.get("subject"):
        yield Look("then", index, "subject")
    if do in ("tell", "email_client", "comment") and not action.get("text"):
        yield Look("then", index, "text")


def _walk_change(index, action, trigger, about, one_project):
    if len(action) == 1:
        yield Look("then", index, "nothing_to_change")
    if state_id := (action.get("state") or {}).get("id"):
        yield Look("then", index, "state", state_id, "state", one_project)
    yield from _walk_people(index, (action.get("people") or {}).get("who", ()), trigger, about)
    for label in (action.get("labels") or {}).get("ids", ()):
        yield Look("then", index, "label", label, "label", one_project)
    if action.get("module"):
        yield Look("then", index, "module", action["module"], "module", one_project)


def find_things(looks, user, workspace):
    """``{(kind, id): (name, project id)}`` of whatever this person can open. One query for each kind."""
    ids = {}
    for look in looks:
        if look.id:
            ids.setdefault(look.kind, set()).add(look.id)
    found = {}
    if ids.keys() & {"project", "state", "label", "module"}:
        projects = team_project_ids(user, workspace.slug)
    if "project" in ids:
        rows = Project.objects.filter(workspace=workspace, id__in=projects & {UUID(value) for value in ids["project"]})
        found |= {("project", str(pk)): (name, str(pk)) for pk, name in rows.values_list("id", "name")}
    for kind, model in (("state", State), ("label", Label), ("module", Module)):
        if kind in ids:
            rows = model.objects.filter(workspace=workspace, project_id__in=projects, id__in=ids[kind])
            found |= {
                (kind, str(pk)): (name, str(project_id))
                for pk, name, project_id in rows.values_list("id", "name", "project_id")
            }
    if "client" in ids:
        rows = clients_for(user, workspace.slug).filter(id__in=ids["client"])
        found |= {("client", str(pk)): (name, None) for pk, name in rows.values_list("id", "name")}
    if "stage" in ids and Money(user, workspace.slug).sees_some:
        rows = DealStage.objects.filter(workspace=workspace, id__in=ids["stage"])
        found |= {("stage", str(stage.id)): (title_of(stage), None) for stage in rows}
    if "person" in ids:
        rows = on_team(workspace.slug).filter(member_id__in=ids["person"], member__is_bot=False)
        found |= {
            ("person", str(row.member_id)): (person_name(row.member), None) for row in rows.select_related("member")
        }
    return found


def _part(look):
    part = {"part": look.part, "index": look.index, "code": look.code}
    return {**part, "path": list(look.path)} if look.path else part


def missing_parts(automation, offer=None):
    """What keeps a rule from running: ``[{part, index, code, path?}]``. Empty parts, and things that are gone or
    that its owner can't open."""
    looks = list(_walk(content_of(automation), offer or Offer(automation.workspace.slug)))
    found = find_things(looks, automation.owner, automation.workspace)
    missing = []
    for look in looks:
        if look.id:
            thing = found.get((look.kind, look.id))
            if thing and (look.project_id is None or look.project_id == thing[1]):
                continue
        if _part(look) not in missing:
            missing.append(_part(look))
    return missing


def unfinished_list(content, offer):
    """What's still empty in the filter of a list, so it can't be counted yet."""
    looks = [look for look in _walk(content, offer) if look.part == "when" and not look.id]
    return [_part(look) for look in looks if look.code != "clock"]


def names_for(automations, reader, slug):
    """``{id: name}`` of everything these rules refer to. Whatever the reader can't open is left out."""
    automations = list(automations)
    if not automations:
        return {}
    offer = Offer(slug)
    looks = [look for automation in automations for look in _walk(content_of(automation), offer)]
    return {pk: name for (_, pk), (name, _) in find_things(looks, reader, automations[0].workspace).items()}


def uses_money(content, offer):
    """Whether a rule looks at amounts, so its owner has to be someone who sees them."""
    trigger = content["trigger"]
    about = offer.about(trigger)
    known = offer.triggers.get(trigger.get("key"))
    fields = fields_for(trigger, about)
    groups = [content["conditions"], (trigger.get("each") or {}).get("conditions")]
    used = [fields.get(item.get("field")) for group in groups for _, item in leaves(group or {})]
    return bool(known and known.is_money) or any(field and field.is_money for field in used)


def problems(automations, offer):
    """``owner_problems``, and a rule that uses amounts its owner no longer sees."""
    found = owner_problems(automations)
    for automation in automations:
        if not found[automation.id] and not _sees_enough(automation, offer):
            found[automation.id] = "owner_lost_access"
    return found


def _sees_enough(automation, offer):
    owner, slug = automation.owner, automation.workspace.slug
    if uses_money(content_of(automation), offer) and not sees_money(owner, slug):
        return False
    finishes = any(action["do"] == "finish_budget" for action in automation.actions)
    return not finishes or Money(owner, slug).sees_some


def warnings(automation):
    """What's allowed, and maybe not what someone wants."""
    offer = Offer(automation.workspace.slug)
    trigger, about = automation.trigger, offer.about(automation.trigger)
    result = []
    for index, action in enumerate(automation.actions):
        if action["do"] == "tell":
            result += _people_outside(automation, index, action)
            if trigger.get("key") in money_triggers():
                result += _people_without_money(automation, index, action)
        known = {word.key for word in words_for(about, trigger.get("key"))}
        result += [
            {"code": "word_not_for_client", "index": index, "word": word}
            for word in dict.fromkeys(words_in(_text_for_client(automation, action)))
            if word in known and not is_for_client(word, about)
        ]
        result += _hidden_new_item(automation, index)
    each = trigger.get("each") or {}
    if trigger.get("key") == CLOCK and automation.owner and about and any(leaves(each.get("conditions") or {})):
        result += _long_list(automation, about, each)
    return result


def _text_for_client(automation, action):
    """What a client can read of this step."""
    if action["do"] == "email_client" or (action["do"] == "comment" and action.get("for_client")):
        return f"{action.get('subject') or ''} {action.get('text') or ''}"
    if action["do"] != "make_work_item":
        return ""
    # In a project whose client sees all new work, they read the name of what the rule makes
    projects = Project.objects.filter(id__in=team_project_ids(automation.owner, automation.workspace.slug))
    if target := (action.get("project") or {}).get("id"):
        projects = projects.filter(id=target)
    elif not automation.is_everywhere:
        projects = projects.filter(id__in=automation.project_ids)
    companies = {}
    for project_id, shares in ClientCompanyProject.objects.filter(
        project__in=projects, company__deleted_at__isnull=True
    ).values_list("project_id", "company__shares_new_work"):
        companies.setdefault(project_id, []).append(shares)
    return (action.get("name") or "") if [True] in companies.values() else ""


def _hidden_new_item(automation, index):
    """Words about work an earlier step makes in another project. They stay empty for whoever isn't on that one."""
    actions, action = automation.actions, automation.actions[index]
    texts = f"{action.get('subject') or ''} {action.get('text') or ''} {action.get('name') or ''}"
    words = [word for word in dict.fromkeys(words_in(texts)) if word in NEW_ITEM_WORDS]
    maker = next((step for step in reversed(actions[:index]) if step["do"] == "make_work_item"), None)
    target = ((maker or {}).get("project") or {}).get("id")
    if not words or not target or (not automation.is_everywhere and automation.project_ids == [target]):
        return []
    if action["do"] == "email_client" or action.get("for_client"):
        # Never for a client, wherever it is
        return []
    if action["do"] == "make_work_item" and (action.get("project") or {}).get("id") == target:
        return []
    people = action.get("people") or ()
    if action["do"] == "tell" and people and all("user" in person for person in people):
        ids = {person["user"] for person in people}
        if len(on_projects([target], ids, automation.workspace.slug)) == len(ids):
            return []
    return [{"code": "new_item_hidden", "index": index, "word": word} for word in words]


def _people_outside(automation, index, action):
    """People who are told about work in projects they aren't in. They'd be skipped there."""
    user_ids = [person["user"] for person in action.get("people") or () if "user" in person]
    if automation.is_everywhere or not user_ids:
        return []
    projects = set(automation.project_ids)
    is_on = {}
    for user_id, project_id in ProjectMember.objects.filter(
        project_id__in=projects, member_id__in=user_ids, is_active=True
    ).values_list("member_id", "project_id"):
        is_on.setdefault(str(user_id), set()).add(str(project_id))
    return [
        {"code": "not_on_projects", "index": index, "user_id": user_id}
        for user_id in user_ids
        if is_on.get(user_id, set()) != projects
    ]


def _people_without_money(automation, index, action):
    """People who can't be told that a margin is low, as that gives the number away."""
    user_ids = [person["user"] for person in action.get("people") or () if "user" in person]
    with_money = {str(user_id) for user_id in who_sees_money(user_ids, automation.workspace.slug)}
    return [
        {"code": "no_money", "index": index, "user_id": user_id} for user_id in user_ids if user_id not in with_money
    ]


def _long_list(automation, about, each):
    if any(part["part"] in ("where", "when", "if") for part in missing_parts(automation)):
        return []
    ctx = Ctx(workspace=automation.workspace, owner=automation.owner, now=timezone.now())
    groups = [each["conditions"], automation.conditions]
    rows = matching(about, groups, ctx, is_everywhere=automation.is_everywhere, project_ids=automation.project_ids)
    total = rows.count()
    return [{"code": "list_filter_soon_full", "total": total}] if total > MAX_RECORDS else []


def matches_data(data, user, workspace):
    """How many records a list would hold, and the first few of them. Someone sees only what they can open."""
    each = {"about": data.get("about"), "conditions": data.get("conditions"), "as": "each"}
    content = draft_content({**data, "trigger": {"key": CLOCK, "each": each}}, user, workspace)
    offer = Offer(workspace.slug)
    if missing := unfinished_list(content, offer):
        raise RuleError("Fill in the filter first.", missing=missing)
    about = offer.about(content["trigger"])
    ctx = Ctx(workspace=workspace, owner=user, now=timezone.now())
    rows = matching(
        about,
        [content["trigger"]["each"]["conditions"]],
        ctx,
        is_everywhere=content["is_everywhere"],
        project_ids=content["project_ids"],
    )
    return {
        "total": rows.count(),
        "limit": MAX_RECORDS,
        "first": [about.name(record) for record in rows.order_by("created_at", "id")[:FIRST_MATCHES]],
    }
