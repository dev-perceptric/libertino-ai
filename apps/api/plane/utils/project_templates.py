# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Project templates: turning a project into something reusable, and starting a new one from it.

Building the project itself happens in project_template_build.
"""

# Python imports
import re
from collections import Counter, defaultdict
from datetime import timedelta

# Third party imports
import pytz

# Django imports
from django.db.models import Min

# Module imports
from plane.db.models import (
    Issue,
    IssueAssignee,
    IssueLabel,
    IssueLink,
    IssueRelation,
    IssueView,
    Label,
    Module,
    ModuleIssue,
    ModuleMember,
    Page,
    RepeatedWorkItem,
    RepeatRule,
    State,
    WorkspaceMember,
)
from plane.db.models.state import StateGroup
from plane.utils import registry
from plane.utils.client_portal import person_name
from plane.utils.work_item_copy import fresh_text

PARTS = (
    "states",
    "labels",
    "modules",
    "work_items",
    "sub_items",
    "relations",
    "pages",
    "views",
    "settings",
    "repeating_work",
)
NEEDS_WORK_ITEMS = {"sub_items", "relations", "repeating_work"}
MAX_ITEMS = 1000
SETTINGS = (
    "description",
    "logo_props",
    "module_view",
    "cycle_view",
    "issue_views_view",
    "page_view",
    "intake_view",
    "is_time_tracking_enabled",
    "archive_in",
    "close_in",
    # Repeating work appears when the day starts there
    "timezone",
)
# New work starts here, whatever became of the original
FRESH_GROUPS = (StateGroup.BACKLOG.value, StateGroup.UNSTARTED.value)
# What a saved view can filter on that exists in the new project too. The older filters use other names
MAPPED_FILTERS = {"state_id", "label_id", "module_id", "state", "labels", "module"}
DROPPED_FILTERS = {
    "cycle_id", "assignee_id", "created_by_id", "mention_id", "subscriber_id", "project_id",
    "cycle", "assignees", "created_by", "mentions", "subscriber", "project",
}  # fmt: skip
MENTIONED = re.compile(r'entity_identifier="([0-9a-fA-F-]{36})"')


def project_icon(name):
    """What stands next to a project's name where nobody picked something."""
    return {"in_use": "icon", "icon": {"name": name, "color": "#6d7b8a"}}


class TemplateError(Exception):
    """Something the person can fix. The message is safe to show."""

    def __init__(self, message, **extra):
        super().__init__(message)
        self.payload = {"error": message, **extra}


class TemplatePart:
    """Something else a template keeps, such as milestones. Features add theirs to TEMPLATE_PARTS.

    Dates are days from ``start``, and ``ids`` maps the old ids of everything copied so far to the new ones.
    """

    key = ""
    # Set before create, from the template
    moves_weekends = True

    def collect(self, project, start):
        """The project's records as a list of dicts that fit in JSON."""
        raise NotImplementedError

    def create(self, project, items, ids, start, actor):
        """Make those records in a new project. Runs in the transaction that makes the project."""
        raise NotImplementedError

    def day(self, start, days):
        return real_day(start, days, self.moves_weekends)


def distance(start, day):
    """Days from the start: 0 is the first day, and work before it is negative."""
    return (day - start).days if day else None


def real_day(start, days, moves_weekends):
    if days is None:
        return None
    try:
        day = start + timedelta(days=days)
        if moves_weekends and day.weekday() > 4:
            day += timedelta(days=7 - day.weekday())
    except OverflowError:
        return None
    return day


class Roles:
    """The roles people have in a project. Only roles with work get an id and end up in the template."""

    def __init__(self, names):
        self.names = {str(user_id): " ".join(name.split()) for user_id, name in names.items()}
        self.keeps_people = False
        self.found = {}

    @classmethod
    def keeping(cls, user_ids):
        """A role per person, named after their id. For a copy, where two designers stay two people."""
        roles = cls({user_id: str(user_id) for user_id in user_ids})
        roles.keeps_people = True
        return roles

    def of(self, user_id):
        name = self.names.get(str(user_id))
        if not name:
            return None
        role = self.found.setdefault(name.casefold(), {"id": f"r{len(self.found) + 1}", "name": name})
        return role["id"]

    def mention(self, user_id, person):
        """What stands in a text where someone was mentioned. None leaves the mention as it is."""
        role = self.names.get(str(user_id))
        if self.keeps_people and role:
            return None
        name = role or person
        return f"@{name}" if name else ""

    def as_list(self):
        return list(self.found.values())


def registered_parts():
    return [part() for part in registry.load(registry.TEMPLATE_PARTS)]


def project_day(project, moment):
    """The date of a moment where the project is."""
    return moment.astimezone(pytz.timezone(project.timezone)).date()


def map_filters(filters, ids):
    """A view's filters with the ids of the new project. What only makes sense in the old one is dropped."""
    mapped = {}
    for key, value in (filters or {}).items():
        field = key.split("__")[0]
        if key in ("and", "or"):
            value = [row for row in (map_filters(row, ids) for row in value) if row]
        elif key == "not":
            value = map_filters(value, ids)
        elif field in DROPPED_FILTERS:
            continue
        elif field in MAPPED_FILTERS and value:
            is_list = isinstance(value, list)
            new_ids = [ids[row] for row in (value if is_list else str(value).split(",")) if row in ids]
            value = new_ids if is_list else ",".join(new_ids)
        else:
            mapped[key] = value
            continue
        if value:
            mapped[key] = value
    return mapped


class ProjectContent:
    """Reads what a project holds. Comments, hours, files, clients and private things are never looked at."""

    def __init__(self, project):
        self.project = project

    def states(self):
        return State.objects.filter(project=self.project).order_by("sequence")

    def labels(self):
        return Label.objects.filter(project=self.project).order_by("sort_order", "created_at")

    def modules(self):
        return Module.objects.filter(project=self.project, archived_at__isnull=True).order_by("sort_order")

    def pages(self):
        return Page.objects.filter(
            project_pages__project=self.project,
            project_pages__deleted_at__isnull=True,
            access=Page.PUBLIC_ACCESS,
            archived_at__isnull=True,
        ).order_by("created_at")

    def views(self):
        # 1 is public here, for pages it's 0
        return IssueView.objects.filter(project=self.project, access=1, archived_at__isnull=True).order_by("sort_order")

    def work_items(self):
        # Like issue_objects, except that an archived project can be reused too
        return (
            Issue.objects.filter(project=self.project, archived_at__isnull=True, is_draft=False)
            .exclude(state__group=StateGroup.TRIAGE.value)
            .order_by("sort_order", "created_at")
        )

    def relations(self, item_ids):
        return IssueRelation.objects.filter(
            project=self.project, issue_id__in=item_ids, related_issue_id__in=item_ids
        ).order_by("created_at")

    def rules(self, item_ids):
        """Repeating work that still goes on. A paused rule counts: closing a project pauses them all."""
        return RepeatRule.objects.filter(project=self.project, issue_id__in=item_ids, next_date__isnull=False).order_by(
            "created_at"
        )

    def copies(self, item_ids):
        """What repeating work made so far. In a new project the rule makes it again, each on its day."""
        rules = self.rules(item_ids)
        made = RepeatedWorkItem.objects.filter(rule__in=rules, issue_id__in=item_ids)
        # One that repeats by itself is an original too
        return set(made.values_list("issue_id", flat=True)) - set(rules.values_list("issue_id", flat=True))

    def item_tree(self, with_sub_items=True, with_copies=True):
        """{work item id: parent id}, parents first. A sub-item whose parent isn't there is a normal work item."""
        parents = dict(self.work_items().values_list("id", "parent_id"))
        left_out = set() if with_copies else self.copies(parents)
        children = defaultdict(list)
        for item_id, parent_id in parents.items():
            if item_id not in left_out:
                children[parent_id if parent_id in parents else None].append(item_id)
        if not with_sub_items:
            return dict.fromkeys(children[None])
        tree, level = {}, [(item_id, None) for item_id in children[None]]
        while level:
            tree.update(level)
            level = [(child, item_id) for item_id, _ in level for child in children[item_id]]
        return tree


def describe_project(project):
    """What saving or copying this project can take along, for the person who has to choose."""
    content = ProjectContent(project)
    tree = content.item_tree(with_copies=False)
    top_level = sum(parent is None for parent in tree.values())
    modules = list(content.modules().values("id", "lead_id"))
    counts = {
        "states": content.states().count(),
        "labels": content.labels().count(),
        "modules": len(modules),
        "work_items": top_level,
        "sub_items": len(tree) - top_level,
        "relations": content.relations(tree).count(),
        "pages": content.pages().count(),
        "views": content.views().count(),
        "settings": 1,
        "repeating_work": content.rules(tree).count(),
    }
    start = first_day(project)
    for part in registered_parts():
        counts[part.key] = len(part.collect(project, start))
    return {
        "name": project.name,
        "start_date": start,
        "parts": [{"key": key, "count": count} for key, count in counts.items()],
        # With the copies, which come along if the repeating work doesn't
        "people": _people(project, content.item_tree(), modules),
    }


def first_day(project):
    """Where its work begins, for projects without a start date too."""
    if project.start_date:
        return project.start_date
    content = ProjectContent(project)
    dates = []
    for rows in (content.modules(), content.work_items()):
        for row in rows.values_list("start_date", "target_date"):
            dates.extend(row)
    return min(filter(None, dates), default=None) or project_day(project, project.created_at)


def _people(project, item_ids, modules):
    """Everyone with work in the project, the busiest first, with their job as a first idea for their role."""
    work = Counter(IssueAssignee.objects.filter(issue_id__in=item_ids).values_list("assignee_id", flat=True))
    members = ModuleMember.objects.filter(module_id__in=[row["id"] for row in modules])
    ids = {*work, project.project_lead_id, *members.values_list("member_id", flat=True)}
    ids.update(row["lead_id"] for row in modules)
    people = WorkspaceMember.objects.filter(workspace_id=project.workspace_id, member_id__in=ids - {None})
    rows = [
        {
            "id": str(person.member_id),
            "name": person_name(person.member),
            "role": (person.company_role or "").strip(),
            "work_items": work[person.member_id],
        }
        for person in people.select_related("member")
    ]
    return sorted(rows, key=lambda row: (-row["work_items"], row["name"]))


def collect_content(project, *, parts, start, roles):
    """A project as JSON. Ids are the old ones and only link things inside it. Raises TemplateError."""
    parts = set(parts)
    if NEEDS_WORK_ITEMS & parts and "work_items" not in parts:
        raise TemplateError("Sub-items, relations and repeating work need the work items. Add those too.")
    content = ProjectContent(project)
    tree = {}
    if "work_items" in parts:
        tree = content.item_tree("sub_items" in parts, with_copies="repeating_work" not in parts)
    if len(tree) > MAX_ITEMS:
        raise TemplateError(
            f"This project has more than {MAX_ITEMS} work items. Archive the finished ones or leave work items out."
        )
    items = Issue.objects.defer("description_binary", "description_json").in_bulk(tree)
    pages = list(content.pages().defer("description_binary", "description_json")) if "pages" in parts else []
    states = list(content.states()) if "states" in parts else []
    labels = list(content.labels()) if "labels" in parts else []
    modules = list(content.modules()) if "modules" in parts else []
    settings = _settings(project, start) if "settings" in parts else {}
    points = (settings.get("estimate") or {}).get("points", [])
    # What the rest may point at
    known = {str(row.id): str(row.id) for row in (*states, *labels, *modules)}
    known.update((row["id"], row["id"]) for row in points)

    names = _mentioned_names(project, [row.description_html for row in (*items.values(), *pages)])
    item_ids = {str(item_id): str(item_id) for item_id in tree}

    def text(html):
        return fresh_text(html, mention=lambda user_id: roles.mention(user_id, names.get(user_id, "")), items=item_ids)

    def days(first, last):
        return {"start": distance(start, first), "due": distance(start, last)}

    # The lead first, so theirs is the first role people see
    lead = roles.of(project.project_lead_id)
    members = _grouped(ModuleMember, "module_id", "member_id", [row.id for row in modules])
    assignees = _grouped(IssueAssignee, "issue_id", "assignee_id", tree)
    item_labels = _grouped(IssueLabel, "issue_id", "label_id", tree)
    item_modules = _grouped(ModuleIssue, "issue_id", "module_id", tree)
    links = defaultdict(list)
    for link in IssueLink.objects.filter(issue_id__in=tree).order_by("created_at"):
        links[link.issue_id].append({"title": link.title or "", "url": link.url})
    fresh_state = _fresh_states(states)

    return {
        "version": 1,
        "lead": lead,
        # Not one of the settings: a private project never becomes a public one because someone left those out
        "network": project.network,
        "settings": settings,
        "states": [
            {
                "id": str(row.id),
                "name": row.name,
                "color": row.color,
                "group": row.group,
                "description": row.description,
                "default": row.default,
            }
            for row in states
        ],
        "labels": [
            {"id": str(row.id), "name": row.name, "color": row.color, "parent": known.get(str(row.parent_id))}
            for row in labels
        ],
        "modules": [
            {
                "id": str(row.id),
                "name": row.name,
                "description": row.description,
                **days(row.start_date, row.target_date),
                "lead": roles.of(row.lead_id),
                "members": _roles_of(roles, members[row.id]),
                "logo_props": row.logo_props,
            }
            for row in modules
        ],
        "work_items": [
            {
                "id": str(item_id),
                "parent": str(parent_id) if parent_id else None,
                "name": items[item_id].name,
                "text": text(items[item_id].description_html),
                "priority": items[item_id].priority,
                "state": fresh_state.get(items[item_id].state_id),
                **days(items[item_id].start_date, items[item_id].target_date),
                "roles": _roles_of(roles, assignees[item_id]),
                "labels": [str(row) for row in item_labels[item_id] if str(row) in known],
                "modules": [str(row) for row in item_modules[item_id] if str(row) in known],
                "estimate": known.get(str(items[item_id].estimate_point_id)),
                "links": links[item_id],
            }
            for item_id, parent_id in tree.items()
        ],
        "relations": [
            {"item": str(row.issue_id), "other": str(row.related_issue_id), "type": row.relation_type}
            for row in (content.relations(tree) if "relations" in parts else [])
        ],
        "pages": [{"id": str(row.id), "name": row.name, "text": text(row.description_html)} for row in pages],
        "views": [
            {
                "name": row.name,
                "description": row.description,
                "filters": map_filters(row.filters, known),
                "rich_filters": map_filters(row.rich_filters, known),
                "display_filters": row.display_filters,
                "display_properties": row.display_properties,
                "logo_props": row.logo_props,
            }
            for row in (content.views() if "views" in parts else [])
        ],
        "repeating_work": [
            {
                "item": str(row.issue_id),
                "unit": row.unit,
                "every": row.every,
                "weekdays": row.weekdays,
                "month_day": row.month_day,
                "first": distance(start, _first_date(row)),
                "lasts": distance(start, row.ends_on),
                "waits_for_last": row.waits_for_last,
                "copies": row.copies,
                "due_after": row.due_after,
            }
            for row in (_with_first_copy(content.rules(tree)) if "repeating_work" in parts else [])
        ],
        "parts": {part.key: part.collect(project, start) for part in registered_parts() if part.key in parts},
        # Last, because the rows above are what give roles their ids
        "roles": roles.as_list(),
    }


def _settings(project, start):
    estimate = project.estimate
    return {
        **{field: getattr(project, field) for field in SETTINGS},
        "deadline": distance(start, project.target_date),
        "estimate": {
            "name": estimate.name,
            "type": estimate.type,
            "points": [
                {"id": str(row.id), "key": row.key, "value": row.value, "description": row.description}
                for row in estimate.points.order_by("key")
            ],
        }
        if estimate and not estimate.deleted_at
        else None,
    }


def _with_first_copy(rules):
    return rules.annotate(first_copy=Min("copies_made__date"))


def _first_date(rule):
    """When a rule began. A new rhythm moves ``starts_on``, but not what it made before."""
    return min(rule.starts_on, rule.first_copy or rule.starts_on)


def _fresh_states(states):
    """Which state new work starts in, for every state the original can be in."""
    fresh = [row for row in states if row.group in FRESH_GROUPS]
    first = next((row for row in fresh if row.default), fresh[0] if fresh else None)
    return {row.id: str((row if row in fresh else first).id) for row in states if first}


def _grouped(model, owner, value, owner_ids):
    rows = defaultdict(list)
    query = model.objects.filter(**{f"{owner}__in": owner_ids}).order_by("created_at")
    for owner_id, found in query.values_list(owner, value):
        rows[owner_id].append(found)
    return rows


def _roles_of(roles, user_ids):
    """Two people with the same role are one role."""
    return list(dict.fromkeys(role for user_id in user_ids if (role := roles.of(user_id))))


def _mentioned_names(project, texts):
    """{user id: name} of people of this workspace. An id in a text can be anyone's."""
    ids = {user_id for html in texts if html and "<mention-component" in html for user_id in MENTIONED.findall(html)}
    if not ids:
        return {}
    people = WorkspaceMember.objects.filter(workspace_id=project.workspace_id, member_id__in=ids)
    return {str(row.member_id): person_name(row.member) for row in people.select_related("member")}
