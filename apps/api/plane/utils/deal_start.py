# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Starting the work of a won deal in one go: its project, its dates, who leads it and who gets into the portal."""

# Python imports
import copy
import re
from dataclasses import asdict, dataclass, field
from datetime import date

# Django imports
from django.core.cache import cache
from django.db import IntegrityError, transaction
from django.utils import timezone

# Third party imports
from rest_framework.exceptions import ValidationError

# Module imports
from plane.app.permissions import ROLE
from plane.app.views.budget.budget import RetainerDates
from plane.app.views.portal.client import default_intake
from plane.app.views.portal.team import first_free, make_project
from plane.bgtasks.client_portal_task import client_invitation_email
from plane.bgtasks.webhook_task import model_activity
from plane.db.models import (
    START_WORK,
    BudgetKind,
    BudgetPeriod,
    ClientCompany,
    ClientCompanyProject,
    ClientContact,
    Project,
    ProjectMember,
    ProjectTemplate,
)
from plane.utils.activity import record_activity
from plane.utils.budget_history import budget_facts, record_budget
from plane.utils.budget_periods import PeriodSums, period_of, rearrange_periods, terms_for, today_in
from plane.utils.client_portal import companies_for_project, invite_contact
from plane.utils.deal_rules import (
    KEEP_START,
    DealError,
    check_client,
    check_not_started,
    has_time,
    start_key,
    team_of,
)
from plane.utils.deal_value import agreed_total, is_priced, last_day, money_text
from plane.utils.deals import hold_budget
from plane.utils.modules import module_on
from plane.utils.project_template_jobs import BROKEN, clean_name, make_job
from plane.utils.project_template_store import content_of, language_of
from plane.utils.project_templates import TemplateError
from plane.utils.proposals import agreed_start
from plane.utils.time_tracking import admin_project_ids, is_workspace_admin, team_project_ids

MAX_YEARS_AHEAD = 10
# What the build of a template calls the fields of the form
FIELDS = {"name": "project_name", "roles": "roles"}


@dataclass(frozen=True)
class StartAnswers:
    """What someone filled in, checked. The ids are text, so it can travel to a worker."""

    starts_on: date
    # An existing project, or the name of a new one
    project_id: str | None = None
    project_name: str = ""
    template_id: str | None = None
    roles: dict = field(default_factory=dict)
    # None leaves the people of an existing project as they are
    lead_id: str | None = None
    is_first_by_day: bool = False
    contact_ids: list = field(default_factory=list)

    def as_text(self):
        return {**asdict(self), "starts_on": self.starts_on.isoformat()}

    @classmethod
    def from_text(cls, data):
        return cls(**{**data, "starts_on": date.fromisoformat(data["starts_on"])})


def start_choices(deal, *, by, starts_on=None) -> dict:
    """What the form can be filled in with."""
    workspace, client, budget = deal.workspace, deal.client, deal.budget
    is_fixed = _is_first_day_fixed(budget)
    # Someone can have picked it on the budget already, and the client can have agreed to one
    starts_on = (not is_fixed and starts_on) or budget.starts_on or agreed_start(deal) or today_in(workspace)
    projects, theirs = usable_projects(deal, by), set(client.company_projects.values_list("project_id", flat=True))
    runs = _run_by(by, workspace)
    lead = deal.owner if deal.owner and team_of(workspace).filter(member=deal.owner).exists() else by
    return {
        "project_name": _free_name(deal),
        "projects": [
            {
                "id": str(project.id),
                "name": project.name,
                "is_clients": project.id in theirs,
                "can_set_lead": runs(project),
            }
            for project in sorted(projects, key=lambda project: (project.id not in theirs, project.name.lower()))
        ],
        # The one it had before the deal was reopened
        "project_id": next((str(row.id) for row in projects if row.id == budget.project_id), None),
        "lead_id": str(lead.id),
        "starts_on": starts_on,
        "is_first_day_fixed": is_fixed,
        "is_first_by_day": budget.is_first_by_day,
        "client_sees_new_work": client.shares_new_work,
        "has_services": budget.services.exists(),
        "contacts": [
            {
                "id": str(contact.id),
                "name": contact.name,
                "email": contact.email,
                "is_main": contact.id == deal.main_contact_id,
            }
            for contact in invitable(client)
        ],
        "first_month": None if is_fixed else _first_month(deal, starts_on),
    }


def _is_first_day_fixed(budget):
    """The months of a retainer can't move under time that's on them."""
    return budget.kind == BudgetKind.RETAINER and has_time(budget)


def _free_name(deal):
    """Project names allow fewer characters than names of deals."""
    name = " ".join(re.sub(r"[^\w\s]", " ", deal.name.replace("&", " and ")).split()) or "Project"
    taken = Project.objects.filter(workspace=deal.workspace, name__startswith=name).values_list("name", flat=True)
    return first_free(name, set(taken), " ")


def usable_projects(deal, user):
    """Projects this person works in that are for this client or for none, because clients never share one here."""
    others = ClientCompanyProject.objects.exclude(company_id=deal.client_id).filter(company__deleted_at__isnull=True)
    return list(
        Project.objects.filter(
            pk__in=team_project_ids(user, deal.workspace.slug), workspace=deal.workspace, archived_at__isnull=True
        ).exclude(pk__in=others.values("project_id"))
    )


def _run_by(user, workspace):
    """Whether this person runs a project, as a question to ask about many."""
    is_admin, projects = is_workspace_admin(user, workspace.slug), admin_project_ids(user, workspace.slug)
    return lambda project: is_admin or project.id in projects


def invitable(client):
    """Contacts who aren't in the portal yet. Someone from the team already sees more than a client."""
    if not module_on(client.workspace.slug, "clients"):
        return ClientContact.objects.none()
    team = team_of(client.workspace).values("member__email")
    contacts = ClientContact.objects.filter(company=client, invited_at__isnull=True, user__isnull=True)
    return contacts.exclude(email__in=team).order_by("created_at")


def _first_month(deal, starts_on):
    """What a retainer's first month comes to in full and by the day, when it doesn't start on the first."""
    budget = deal.budget
    if budget.kind != BudgetKind.RETAINER:
        return None
    first, last = period_of(starts_on, budget.every)
    lines = [line for line in budget.services.filter(closed_at__isnull=True) if is_priced(_with(line, budget=budget))]
    if starts_on == first or not lines:
        return None
    today = today_in(deal.workspace)
    # The same sums as the month gets once it's there
    month = BudgetPeriod(starts_on=starts_on, ends_on=last)
    budget_then = _with(budget, starts_on=starts_on, is_first_by_day=True)
    then = [_with(line, budget=budget_then) for line in lines]
    by_day = sum(PeriodSums(_with(line, **terms_for(line, starts_on)), today=today, period=month).fee for line in then)
    return {
        "starts_on": starts_on,
        "days": (last - starts_on).days + 1,
        "of_days": (last - first).days + 1,
        "full": money_text(agreed_total(lines, today), budget.currency),
        "by_day": money_text(by_day, budget.currency),
    }


def _with(line, **fields):
    line = copy.copy(line)
    for name, value in fields.items():
        setattr(line, name, value)
    return line


def check_answers(deal, *, by, data) -> StartAnswers:
    """The answers, or a DealError about the first one that can't work. The caller holds the deal."""
    check_client(deal.client)
    project_id, lead_id = data.get("project_id"), data.get("lead_id")
    _check_first_day(deal, data["starts_on"])
    contact_ids = {str(contact_id) for contact_id in data["contact_ids"]}
    if len(contact_ids) != invitable(deal.client).filter(pk__in=contact_ids).count():
        raise DealError("Someone you ticked can't be invited. Check the list and try again.", field="contact_ids")
    if lead_id and not team_of(deal.workspace).filter(member_id=lead_id).exists():
        raise DealError("Pick someone from the team.", field="lead_id")
    name = ""
    if project_id:
        project = next((row for row in usable_projects(deal, by) if row.id == project_id), None)
        if project is None:
            raise _not_usable()
        _check_lead(project, lead_id, by)
    else:
        name = _clean_name(data["project_name"], deal.workspace)
        lead_id = lead_id or by.id
    return StartAnswers(
        starts_on=data["starts_on"],
        project_id=str(project_id) if project_id else None,
        project_name=name,
        template_id=str(data["template_id"]) if data.get("template_id") and not project_id else None,
        roles={role: str(user_id) if user_id else None for role, user_id in data["roles"].items()},
        lead_id=str(lead_id) if lead_id else None,
        is_first_by_day=data["is_first_by_day"],
        contact_ids=sorted(contact_ids),
    )


def _not_usable():
    return DealError("Pick a project you work in that has no other client.", field="project_id")


def _check_lead(project, lead_id, by):
    """Whoever leads a project runs it, so only someone who runs it already can say who."""
    if lead_id in (None, project.project_lead_id) or _run_by(by, project.workspace)(project):
        return
    raise DealError(f"Only an admin of {project.name} can change who leads it.", field="lead_id")


def _check_first_day(deal, starts_on):
    if starts_on.year > today_in(deal.workspace).year + MAX_YEARS_AHEAD:
        raise DealError("Pick a first day within the next ten years.", field="starts_on")
    if deal.budget.kind == BudgetKind.RETAINER:
        budget = _with(deal.budget, starts_on=starts_on, ends_on=_last_day(deal, starts_on))
        moved = {field for field in ("starts_on", "ends_on") if getattr(budget, field) != getattr(deal.budget, field)}
        try:
            RetainerDates(budget, moved).check()
        except ValidationError as error:
            raise DealError(str(error.detail["error"]), field="starts_on")


def _last_day(deal, starts_on):
    """The one that's on the budget stays, as long as its first day does."""
    budget = deal.budget
    return (starts_on == budget.starts_on and budget.ends_on) or last_day(starts_on, deal.months)


def _clean_name(name, workspace):
    try:
        return clean_name(name, workspace)
    except TemplateError as error:
        raise as_deal_error(error)


def as_deal_error(error):
    return DealError(str(error), field=FIELDS.get(error.payload.get("field")))


# From a template
def queue_start(deal, *, by, answers) -> str:
    """Prepare the project in the background, together with the win. Answers the id of the job.

    The caller holds the deal and queues the task after the commit. Until it's done, nobody else changes the deal.
    """
    template = ProjectTemplate.readable_by(by, deal.workspace.slug).filter(archived_at__isnull=True)
    template = template.filter(pk=answers.template_id).first()
    if template is None:
        raise DealError("Pick another template.", field="template_id")
    try:
        job = make_job(
            content=content_of(template, language_of(by)),
            workspace=deal.workspace,
            user=by,
            name=answers.project_name,
            start=answers.starts_on,
            roles=answers.roles,
            moves_weekends=template.moves_weekends,
            # New work follows the sharing of the client
            client_id=deal.client_id,
            template_id=template.id,
        )
    except TemplateError as error:
        raise as_deal_error(error)
    cache.set(start_key(deal.id), (str(deal.workspace_id), job.id, str(by.id)), KEEP_START)
    return job.id


# All of it
def start_work(deal, *, by, answers, build=None) -> Project:
    """Do everything the form asked. The caller holds a won deal, in one transaction with the win.

    ``build`` makes the project from a template. Emails and webhooks go out after the commit.
    """
    check_not_started(deal)
    # The budget is held before the client and the project, like everywhere
    budget = hold_budget(deal)
    # Time can have landed on it while a template was being built
    _check_first_day(deal, answers.starts_on)
    client = ClientCompany.objects.select_for_update(no_key=True, of=("self",)).get(pk=deal.client_id)
    if build:
        project = build()
        # The build noted the project on the client
        client.refresh_from_db()
    else:
        project = _existing(deal, by, answers) if answers.project_id else _new_project(deal, by, answers)
    _link(client, project)
    if answers.lead_id:
        _give_lead(project, answers.lead_id)
    _set_dates(deal, budget, project, answers, by)
    deal.steps.filter(kind=START_WORK, done_at__isnull=True).update(done_at=timezone.now(), done_by=by)
    deal.started_at = timezone.now()
    deal.save(update_fields=["started_at", "updated_at", "updated_by"])
    for contact in invitable(client).filter(pk__in=answers.contact_ids):
        invite_contact(contact)
        ids = str(contact.id), str(by.id)
        transaction.on_commit(lambda ids=ids: client_invitation_email.delay(*ids))
    record_activity(deal, "started", actor=by)
    return project


def _existing(deal, by, answers):
    # Two deals could pick the same project for two clients
    project = Project.objects.select_for_update(no_key=True, of=("self",)).filter(pk=answers.project_id).first()
    if project is None or project not in usable_projects(deal, by):
        raise _not_usable()
    return project


def _new_project(deal, by, answers):
    workspace = deal.workspace
    # Someone can take the name or the key at the same moment
    for _ in range(5):
        name = _clean_name(answers.project_name, workspace)
        try:
            with transaction.atomic():
                project = make_project(by, workspace, name)
        except IntegrityError:
            continue
        about = {
            "model_name": "project",
            "model_id": str(project.id),
            "requested_data": {"name": project.name, "identifier": project.identifier},
            "current_instance": None,
            "actor_id": by.id,
            "slug": workspace.slug,
            "origin": None,
        }
        transaction.on_commit(lambda: model_activity.delay(**about))
        return project
    raise DealError(BROKEN, status=503)


def _link(client, project):
    if not companies_for_project(project.id, with_archived=True).filter(pk=client.pk).exists():
        ClientCompanyProject.objects.create(company=client, project=project)
    if client.request_project_id is None:
        client.request_project = project
        client.save(update_fields=["request_project", "updated_at", "updated_by"])
        # Requests arrive in Intake
        default_intake(project)


def _give_lead(project, lead_id):
    project.project_lead_id = lead_id
    project.save(update_fields=["project_lead", "updated_at", "updated_by"])
    member, _ = ProjectMember.objects.get_or_create(
        project=project, member_id=lead_id, defaults={"role": ROLE.ADMIN.value, "workspace_id": project.workspace_id}
    )
    if member.role != ROLE.ADMIN.value or not member.is_active:
        member.role, member.is_active = ROLE.ADMIN.value, True
        member.save(update_fields=["role", "is_active", "updated_at", "updated_by"])


def _set_dates(deal, budget, project, answers, by):
    before, was_by_day = budget_facts(budget), budget.is_first_by_day
    if budget.kind == BudgetKind.RETAINER:
        budget.ends_on = _last_day(deal, answers.starts_on)
        if not _is_first_day_fixed(budget):
            budget.is_first_by_day = answers.is_first_by_day
    budget.project, budget.starts_on = project, answers.starts_on
    budget.save(update_fields=["project", "starts_on", "ends_on", "is_first_by_day", "updated_at", "updated_by"])
    rearrange_periods(budget, {"is_first_by_day"} if budget.is_first_by_day != was_by_day else ())
    record_budget(budget, before, actor=by)
