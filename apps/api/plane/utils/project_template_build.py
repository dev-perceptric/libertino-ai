# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Building a project from a template's content, in one transaction."""

# Python imports
import re
import unicodedata
from uuid import uuid4

# Third party imports
from crum import impersonate

# Django imports
from django.db import IntegrityError, transaction
from django.db.models import Q
from django.template.defaultfilters import slugify

# Module imports
from plane.app.permissions import ROLE
from plane.app.serializers import ProjectSerializer
from plane.app.views.portal.client import default_intake
from plane.app.views.portal.team import first_free
from plane.app.views.project.base import set_up_project
from plane.bgtasks.project_template_task import announce_project, copy_files
from plane.db.models import (
    ClientCompany,
    ClientCompanyProject,
    Estimate,
    EstimatePoint,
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
    Project,
    ProjectIdentifier,
    ProjectMember,
    ProjectPage,
    RepeatRule,
    State,
    User,
)
from plane.db.models.state import DEFAULT_STATES, StateGroup
from plane.utils.activity import record_activity
from plane.utils.project_template_jobs import BROKEN, name_taken
from plane.utils.project_templates import SETTINGS, TemplateError, map_filters, project_icon, real_day, registered_parts
from plane.utils.repeating_work import dates_from, first_fit, project_today
from plane.utils.work_item_copy import fresh_text, plan_image_copies, swap_images

BATCH = 500


class Build:
    """What the steps below share. ``ids`` maps the ids in the content to the new ones."""

    def __init__(self, job, user, progress):
        self.job = job
        self.user = user
        self.content = job["content"]
        self.start = job["start"]
        self.project = None
        self.ids = {}
        self.states = {}
        self._progress = progress
        self._done = 0

    def day(self, days):
        return real_day(self.start, days, self.job["moves_weekends"])

    def person(self, role):
        return self.job["roles"].get(role) if role else None

    def people(self, roles):
        return list(dict.fromkeys(person for role in roles if (person := self.person(role))))

    def new_id(self, old_id):
        self.ids[old_id] = str(uuid4())
        return self.ids[old_id]

    def count(self, records=1):
        before = self._done
        self._done += records
        if self._done // 10 > before // 10:
            self._progress(self._done)

    def own(self):
        """Fields of rows that are saved in bulk, which skips what save() fills in."""
        return {"project": self.project, "workspace_id": self.project.workspace_id, "created_by": self.user}


def build_project(job, progress):
    """Make the project a job describes. Has to run inside a transaction, so a failure leaves nothing behind."""
    build = Build(job, User.objects.get(pk=job["user_id"]), progress)
    # Saving a record notes who's signed in, and in the background nobody is
    with impersonate(build.user):
        project = build.project = _make_project(build)
        build.count()
        _make_people(build)
        _make_states(build)
        _make_estimate(build)
        _make_labels(build)
        _make_modules(build)
        # Before the work items, because new work follows the client's sharing
        _link_client(build)
        if project.intake_view:
            default_intake(project)
        texts, files = _plan_texts(build)
        _make_work_items(build, texts)
        _make_relations(build)
        _make_pages(build, texts)
        _make_views(build)
        _make_rules(build)
        _make_parts(build)
        record_activity(project, "created", actor=build.user, source="template")
    if files:
        transaction.on_commit(lambda: copy_files.delay(files))
    transaction.on_commit(lambda: announce_project.delay(str(project.id), job["user_id"], "template"))
    return project


def _make_project(build):
    content, settings, job = build.content, build.content["settings"], build.job
    deadline = build.day(settings.get("deadline"))
    data = {
        **{field: settings[field] for field in SETTINGS if field in settings},
        **({"network": content["network"]} if "network" in content else {}),
        "logo_props": settings.get("logo_props") or project_icon("work"),
        "name": job["name"],
        "start_date": build.start,
        "target_date": deadline if deadline and deadline >= build.start else None,
        "project_lead": build.person(content["lead"]),
    }
    for part, setting in (("modules", "module_view"), ("views", "issue_views_view"), ("pages", "page_view")):
        if content[part]:
            data[setting] = True
    latin = unicodedata.normalize("NFKD", job["name"]).encode("ascii", "ignore").decode()
    key = re.sub(r"[\W_]", "", latin).upper()[:5] or "PROJ"
    # Someone can take the name or the key at the same moment
    for _ in range(5):
        serializer = ProjectSerializer(
            data={**data, "identifier": first_free(key, _taken_keys(job["workspace_id"], key))},
            context={"workspace_id": job["workspace_id"]},
        )
        if not serializer.is_valid():
            if "PROJECT_NAME_ALREADY_EXIST" in serializer.errors.get("name", []):
                raise name_taken(job["name"])
            raise ValueError(f"The template doesn't make a valid project: {serializer.errors}")
        try:
            with transaction.atomic():
                return serializer.save(id=job["id"])
        except IntegrityError:
            continue
    raise TemplateError(BROKEN)


def _taken_keys(workspace_id, key):
    projects = Project.objects.filter(workspace_id=workspace_id, identifier__startswith=key)
    reserved = ProjectIdentifier.objects.filter(workspace_id=workspace_id, name__startswith=key)
    return {*projects.values_list("identifier", flat=True), *reserved.values_list("name", flat=True)}


def _make_people(build):
    member, admin = ROLE.MEMBER.value, ROLE.ADMIN.value
    roles = dict(build.job["team"])
    for person in filter(None, build.job["roles"].values()):
        roles[person] = max(roles.get(person, 0), member)
    if lead := build.person(build.content["lead"]):
        roles[lead] = admin
    # The person who made it gets in with the states
    roles.pop(str(build.user.id), None)
    for person, role in roles.items():
        ProjectMember.objects.create(project=build.project, member_id=person, role=role)


def _make_states(build):
    rows, project = build.content["states"], build.project
    if not rows:
        # build_project announces it, once everything is in
        set_up_project(project, build.user, announce=False)
    else:
        ProjectMember.objects.create(project=project, member=build.user, role=ROLE.ADMIN.value)
        fresh = (StateGroup.BACKLOG.value, StateGroup.UNSTARTED.value)
        first = next(
            (row for row in rows if row["default"]), next((row for row in rows if row["group"] in fresh), rows[0])
        )
        triage = next(state for state in DEFAULT_STATES if state["group"] == StateGroup.TRIAGE.value)
        states = [
            State(
                id=build.new_id(row["id"]),
                name=row["name"],
                slug=slugify(row["name"]),
                color=row["color"],
                group=row["group"],
                description=row["description"],
                sequence=number * 10000,
                default=row is first,
                **build.own(),
            )
            for number, row in enumerate(rows, 1)
        ]
        name = first_free(triage["name"], {row["name"] for row in rows}, " ")
        states.append(
            State(
                name=name,
                slug=slugify(name),
                color=triage["color"],
                group=triage["group"],
                sequence=(len(rows) + 1) * 10000,
                **build.own(),
            )
        )
        State.objects.bulk_create(states)
    build.states = {str(state.id): state for state in State.objects.filter(project=project)}
    build.default_state = next(state for state in build.states.values() if state.default)
    build.count(len(rows))


def _make_estimate(build):
    estimate, project = build.content["settings"].get("estimate"), build.project
    if not estimate:
        return
    project.estimate = Estimate.objects.create(
        project=project, name=estimate["name"], type=estimate["type"], last_used=True
    )
    EstimatePoint.objects.bulk_create(
        [
            EstimatePoint(
                id=build.new_id(row["id"]),
                estimate=project.estimate,
                key=row["key"],
                value=row["value"],
                description=row["description"],
                **build.own(),
            )
            for row in estimate["points"]
        ]
    )
    project.save(update_fields=["estimate"])


def _make_labels(build):
    rows = build.content["labels"]
    for row in rows:
        build.new_id(row["id"])
    Label.objects.bulk_create(
        [
            Label(
                id=build.ids[row["id"]],
                name=row["name"],
                color=row["color"],
                parent_id=build.ids.get(row["parent"]),
                sort_order=number * 10000,
                **build.own(),
            )
            for number, row in enumerate(rows, 1)
        ],
        batch_size=BATCH,
    )
    build.count(len(rows))


def _make_modules(build):
    rows = build.content["modules"]
    Module.objects.bulk_create(
        [
            Module(
                id=build.new_id(row["id"]),
                name=row["name"],
                description=row["description"],
                start_date=build.day(row["start"]),
                target_date=build.day(row["due"]),
                lead_id=build.person(row["lead"]),
                logo_props=row["logo_props"],
                sort_order=number * 10000,
                **build.own(),
            )
            for number, row in enumerate(rows, 1)
        ]
    )
    ModuleMember.objects.bulk_create(
        [
            ModuleMember(module_id=build.ids[row["id"]], member_id=person, **build.own())
            for row in rows
            for person in build.people(row["members"])
        ]
    )
    build.count(len(rows))


def _link_client(build):
    if not build.job["client_id"]:
        return
    # Someone can have removed the client since the job was started
    company = ClientCompany.objects.filter(pk=build.job["client_id"]).first()
    if company is None:
        raise TemplateError("The client you picked isn't there anymore. Pick another one.", field="client_id")
    ClientCompanyProject.objects.create(company=company, project=build.project)
    if company.request_project_id is None:
        company.request_project = build.project
        company.save(update_fields=["request_project"])
        default_intake(build.project)


def _plan_texts(build):
    """The texts of work items and pages, with their own images, and the files to copy after the commit."""
    items, pages, job = build.content["work_items"], build.content["pages"], build.job
    for row in (*items, *pages):
        build.new_id(row["id"])
    texts = {row["id"]: fresh_text(row["text"], items=build.ids) for row in (*items, *pages)}
    if job["template_id"]:
        source = Q(entity_type="PRIVATE_PROJECT_TEMPLATE", entity_identifier=job["template_id"])
    elif job["project_id"]:
        source = Q(project_id=job["project_id"], is_uploaded=True)
    else:
        source = Q(pk__in=[])
    page_ids = {row["id"] for row in pages}

    def make(old_id):
        if old_id in page_ids:
            return {**build.own(), "entity_type": "PAGE_DESCRIPTION", "page_id": build.ids[old_id]}
        return {**build.own(), "entity_type": "ISSUE_DESCRIPTION", "issue_id": build.ids[old_id]}

    new_ids, files = plan_image_copies(texts, source=Q(workspace_id=job["workspace_id"]) & source, make=make)
    return {old_id: swap_images(html, new_ids.get(old_id, {})) for old_id, html in texts.items()}, files


def _make_work_items(build, texts):
    rows, ids = build.content["work_items"], build.ids
    for row in rows:
        # One by one, because saving gives them their number and place, and shares them with the client
        Issue(
            id=ids[row["id"]],
            project=build.project,
            name=row["name"],
            description_html=texts[row["id"]],
            priority=row["priority"],
            state=build.states.get(ids.get(row["state"]), build.default_state),
            parent_id=ids.get(row["parent"]),
            start_date=build.day(row["start"]),
            target_date=build.day(row["due"]),
            estimate_point_id=ids.get(row["estimate"]),
        ).save()
        build.count()

    def link(model, field, values):
        model.objects.bulk_create(
            [model(issue_id=ids[row["id"]], **{field: value}, **build.own()) for row in rows for value in values(row)],
            batch_size=BATCH,
        )

    link(IssueAssignee, "assignee_id", lambda row: build.people(row["roles"]))
    link(IssueLabel, "label_id", lambda row: [ids[label] for label in row["labels"]])
    link(ModuleIssue, "module_id", lambda row: [ids[module] for module in row["modules"]])
    IssueLink.objects.bulk_create(
        [
            IssueLink(issue_id=ids[row["id"]], title=found["title"], url=found["url"], **build.own())
            for row in rows
            for found in row["links"]
        ],
        batch_size=BATCH,
    )


def _make_relations(build):
    rows = build.content["relations"]
    IssueRelation.objects.bulk_create(
        [
            IssueRelation(
                issue_id=build.ids[row["item"]],
                related_issue_id=build.ids[row["other"]],
                relation_type=row["type"],
                **build.own(),
            )
            for row in rows
        ],
        batch_size=BATCH,
    )
    build.count(len(rows))


def _make_pages(build, texts):
    project = build.project
    for row in build.content["pages"]:
        page = Page.objects.create(
            id=build.ids[row["id"]],
            workspace_id=project.workspace_id,
            name=row["name"],
            description_html=texts[row["id"]],
            owned_by=build.user,
            access=Page.PUBLIC_ACCESS,
        )
        ProjectPage.objects.create(workspace_id=project.workspace_id, project=project, page=page)
        build.count()


def _make_views(build):
    for row in build.content["views"]:
        IssueView.objects.create(
            project=build.project,
            name=row["name"],
            description=row["description"],
            filters=map_filters(row["filters"], build.ids),
            rich_filters=map_filters(row["rich_filters"], build.ids),
            display_filters=row["display_filters"],
            display_properties=row["display_properties"],
            logo_props=row["logo_props"],
            access=1,
            owned_by=build.user,
        )
        build.count()


def _make_rules(build):
    today = project_today(build.project)
    for row in build.content["repeating_work"]:
        build.count()
        # Its own rhythm decides the day, so weekends stay
        rule = RepeatRule(
            project=build.project,
            issue_id=build.ids[row["item"]],
            ends_on=real_day(build.start, row["lasts"], False),
            **{field: row[field] for field in RULE_FIELDS},
        )
        first = real_day(build.start, row["first"], False)
        rule.starts_on = first and first_fit(rule, first)
        rule.next_date = next(dates_from(rule, today), None) if rule.starts_on else None
        # Without a next date it's over before it began
        if rule.next_date:
            rule.save()


RULE_FIELDS = ("unit", "every", "weekdays", "month_day", "waits_for_last", "copies", "due_after")


def _make_parts(build):
    for part in registered_parts():
        items = build.content["parts"].get(part.key)
        if items:
            part.moves_weekends = build.job["moves_weekends"]
            part.create(build.project, items, build.ids, build.start, build.user)
            build.count(len(items))
