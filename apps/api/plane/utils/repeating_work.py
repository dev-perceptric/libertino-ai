# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Repeating work: the dates of a rule, and the copy that appears on each of them."""

# Python imports
import json
from calendar import monthrange
from collections import defaultdict
from datetime import date, timedelta
from itertools import count
from uuid import uuid4

# Django imports
from django.conf import settings
from django.db import IntegrityError, transaction
from django.db.models import Q
from django.utils import timezone

# Third party imports
import pytz
from crum import impersonate

# Module imports
from plane.bgtasks.issue_activities_task import issue_activity
from plane.bgtasks.project_template_task import copy_files
from plane.bgtasks.webhook_task import model_activity
from plane.db.models import (
    ClientWorkItem,
    Issue,
    IssueAssignee,
    IssueLabel,
    ModuleIssue,
    Project,
    ProjectMember,
    RepeatedWorkItem,
    RepeatRule,
    User,
)
from plane.db.models.state import StateGroup
from plane.utils.activity import Change, record_activity
from plane.utils.client_portal import person_name
from plane.utils.closing import CloseCheck
from plane.utils.notify import notify
from plane.utils.work_item_copy import fresh_text, plan_file_copies, plan_image_copies, swap_images

FINISHED = (StateGroup.COMPLETED.value, StateGroup.CANCELLED.value)


def _month_date(month, day):
    """``month`` counts from year 0. The 31st is the last day in a shorter month."""
    year, month = divmod(month, 12)
    return date(year, month + 1, min(day, monthrange(year, month + 1)[1]))


def _steps(passed, every):
    """Counts the steps of a rhythm, from the last one that starts before ``passed`` units are over."""
    return (step * every for step in count(max(passed, 0) // every))


def _all_dates(rule, first):
    start = rule.starts_on
    if rule.unit == RepeatRule.Unit.DAY:
        for days in _steps((first - start).days, rule.every):
            yield start + timedelta(days=days)
    elif rule.unit == RepeatRule.Unit.WEEK:
        monday = start - timedelta(days=start.weekday())
        for weeks in _steps((first - monday).days // 7, rule.every):
            for weekday in sorted(rule.weekdays):
                yield monday + timedelta(days=weeks * 7 + weekday)
    else:
        months = 12 if rule.unit == RepeatRule.Unit.YEAR else 1
        month = start.year * 12 + start.month - 1
        passed = (first.year * 12 + first.month - 1 - month) // months
        for steps in _steps(passed, rule.every):
            yield _month_date(month + steps * months, rule.month_day)


def dates_from(rule, first):
    """The rule's dates from ``first`` on, in order, up to its end date. Without one they go on and on."""
    first = max(first, rule.starts_on)
    try:
        for day in _all_dates(rule, first):
            if rule.ends_on and day > rule.ends_on:
                return
            if day >= first:
                yield day
    except (OverflowError, ValueError):
        # After the year 9999
        return


def first_fit(rule, wish, first=None):
    """The first day from ``wish`` on that is one of the days picked. The rhythm then counts from there.

    ``first`` is a later day it can't be before, for a wish that passed: a yearly rule then stays in its month.
    """
    fields = {"unit": rule.unit, "every": 1, "weekdays": rule.weekdays, "month_day": rule.month_day}
    return next(dates_from(RepeatRule(**fields, starts_on=wish), first or wish), None)


def day_in(project, moment):
    """The date of a moment where the project is."""
    return moment.astimezone(pytz.timezone(project.timezone)).date()


def project_today(project):
    return day_in(project, timezone.now())


def date_after_last(rule):
    """The day after the last date it made something for, deleted or not."""
    last = RepeatedWorkItem.objects.filter(rule=rule).values_list("date", flat=True).first()
    return last and last + timedelta(days=1)


def running_rules():
    """Rules that still make copies: their work item and project are there, and nobody paused them."""
    return RepeatRule.objects.filter(
        paused_at__isnull=True,
        next_date__isnull=False,
        issue__isnull=False,
        issue__deleted_at__isnull=True,
        project__archived_at__isnull=True,
        project__deleted_at__isnull=True,
    )


def run_rule(rule_id):
    """Make the copies that are due and answer how many. A failure undoes only the date it happened on."""
    made = 0
    while True:
        with transaction.atomic():
            # Another worker that's at it already goes on alone
            rule = (
                running_rules()
                .select_for_update(of=("self",), skip_locked=True)
                .select_related("project__workspace", "issue__state")
                .filter(pk=rule_id)
                .first()
            )
            if rule is None:
                return made
            day = _due_day(rule)
            if day is None:
                return made
            if make_copy(rule, day):
                made += 1
            following = next(dates_from(rule, day + timedelta(days=1)), None)
            # Without save(), because nobody changed the rule
            RepeatRule.objects.filter(pk=rule.pk).update(next_date=following)


def _due_day(rule):
    """The date to make now, if there is one."""
    today = project_today(rule.project)
    if rule.next_date > today:
        return None
    if not rule.waits_for_last:
        return rule.next_date
    if _last(rule).state.group not in FINISHED:
        return None
    # What was missed while the last one was open doesn't pile up
    day = rule.next_date
    for later in dates_from(rule, rule.next_date):
        if later > today:
            break
        day = later
    return day


def _last(rule):
    """The newest copy that's still there, or the work item itself before the first."""
    made = (
        rule.copies_made.filter(issue__isnull=False, issue__deleted_at__isnull=True)
        .select_related("issue__state")
        .first()
    )
    return made.issue if made else rule.issue


def make_copy(rule, day):
    """The work item for one date, or None if that date was made before."""
    try:
        with transaction.atomic():
            claim = RepeatedWorkItem.objects.create(rule=rule, date=day)
    except IntegrityError:
        return None
    # Saving a record notes who's signed in, and in the background nobody is
    maker = _maker(rule)
    with impersonate(maker):
        copy = _Copy(rule, day, maker).make()
    claim.issue = copy
    claim.save(update_fields=["issue"])
    return copy


def _team(project):
    """{user id: role} of the people who can have work in a project."""
    members = ProjectMember.objects.filter(project=project, is_active=True, role__gte=15).order_by("created_at")
    return dict(members.values_list("member_id", "role"))


def _maker(rule):
    """Whose name is on a copy: who made the rule, or else someone who runs the project."""
    team = _team(rule.project)
    admins = [user_id for user_id, role in team.items() if role == 20]
    wishes = [rule.created_by_id, rule.project.project_lead_id]
    found = next((user_id for user_id in (*(row for row in wishes if row in team), *admins)), None)
    return User.objects.get(pk=found or rule.project.workspace.owner_id)


class _Copy:
    """One work item, with its sub-items, on one date."""

    def __init__(self, rule, day, actor):
        self.rule = rule
        self.day = day
        self.actor = actor
        self.project = rule.project
        self.team = _team(rule.project)
        self.ids = {}
        # People who had this work and left the project
        self.gone = set()

    def make(self):
        items = self._originals()
        self.ids = {item.id: uuid4() for item in items}
        texts, files = self._texts(items)
        shared = ClientWorkItem.objects.filter(issue_id__in=self.ids, is_shared=True)
        self.shared_with = dict(shared.values_list("issue_id", "company_id"))
        copies = {item.id: self._save(item, texts[item.id]) for item in items}
        if "labels" in self.rule.copies:
            self._link(IssueLabel, "label_id", Q(label__deleted_at__isnull=True))
        self._link(ModuleIssue, "module_id", Q(module__deleted_at__isnull=True, module__archived_at__isnull=True))
        people = self._assign() if "people" in self.rule.copies else {}
        if "files" in self.rule.copies:
            files += plan_file_copies(self.ids, project=self.project, actor=self.actor)
        self._announce(copies, people, files)
        return copies[self.rule.issue_id]

    def _originals(self):
        """The work item and everything under it, parents first."""
        items = level = [self.rule.issue]
        while level and "sub_items" in self.rule.copies:
            known = {item.id for item in items}
            children = Issue.issue_objects.filter(project=self.project, parent__in=level).order_by("sort_order")
            level = [item for item in children if item.id not in known]
            items = [*items, *level]
        return items

    def _texts(self, items):
        texts = {
            item.id: fresh_text(
                item.description_html,
                keep_text="text" in self.rule.copies,
                keep_checklists="checklists" in self.rule.copies,
            )
            for item in items
        }

        def make(item_id):
            return {
                "entity_type": "ISSUE_DESCRIPTION",
                "project": self.project,
                "issue_id": self.ids[item_id],
                "created_by": self.actor,
            }

        source = Q(workspace_id=self.project.workspace_id, project_id=self.project.id, is_uploaded=True)
        new_ids, files = plan_image_copies(texts, source=source, make=make)
        return {item_id: swap_images(html, new_ids.get(item_id, {})) for item_id, html in texts.items()}, files

    def _dates(self, item):
        rule, original = self.rule, self.rule.issue
        if item.id == original.id:
            due = None if rule.due_after is None else self.day + timedelta(days=rule.due_after)
            return {"start_date": self.day if original.start_date else None, "target_date": due}
        begin = original.start_date
        if begin is None and original.target_date:
            begin = original.target_date - timedelta(days=rule.due_after or 0)
        moved = self.day - (begin or day_in(self.project, original.created_at))
        return {
            field: day + moved if (day := getattr(item, field)) else None for field in ("start_date", "target_date")
        }

    def _save(self, item, text):
        is_top = item.id == self.rule.issue_id
        parent_id = self.ids.get(item.parent_id)
        if is_top and item.parent_id and Issue.objects.filter(pk=item.parent_id, project=self.project).exists():
            parent_id = item.parent_id
        copy = Issue(
            id=self.ids[item.id],
            project=self.project,
            parent_id=parent_id,
            name=item.name,
            priority=item.priority,
            estimate_point_id=item.estimate_point_id,
            description_html=text,
            **self._dates(item),
        )
        # Gives it a number and a place, and shares it with the client like any new work
        copy.save()
        # But a client sees it only if they see the original. Work from before a client came has no record at all
        seen_by = Q(company_id=self.shared_with.get(item.id))
        ClientWorkItem.objects.filter(~seen_by, issue=copy).update(is_shared=False)
        return copy

    def _link(self, model, field, condition):
        rows = model.objects.filter(condition, issue_id__in=self.ids).order_by("created_at")
        self._bulk_link(model, field, rows.values_list("issue_id", field))

    def _bulk_link(self, model, field, pairs):
        model.objects.bulk_create(
            [
                model(
                    project=self.project,
                    workspace_id=self.project.workspace_id,
                    issue_id=self.ids[item_id],
                    created_by=self.actor,
                    **{field: value},
                )
                for item_id, value in pairs
            ]
        )

    def _assign(self):
        """{original id: user ids}. Whoever left the project is dropped, and someone gets to know."""
        rows = list(
            IssueAssignee.objects.filter(issue_id__in=self.ids)
            .order_by("created_at")
            .values_list("issue_id", "assignee_id")
        )
        here = [(item_id, person) for item_id, person in rows if person in self.team]
        self._bulk_link(IssueAssignee, "assignee_id", here)
        self.gone = {person for _, person in rows if person not in self.team}
        people = defaultdict(list)
        for item_id, person in here:
            people[item_id].append(str(person))
        return people

    def _announce(self, copies, people, files):
        project, actor_id = self.project, str(self.actor.id)
        origin = settings.WEB_URL or settings.APP_BASE_URL
        epoch = int(timezone.now().timestamp())

        def tell():
            if files:
                copy_files.delay(files)
            for item_id, copy in copies.items():
                data = {"name": copy.name, "assignee_ids": people.get(item_id, [])}
                issue_activity.delay(
                    type="issue.activity.created",
                    requested_data=json.dumps({**data, "_source": "rule"}),
                    current_instance=None,
                    issue_id=str(copy.id),
                    actor_id=actor_id,
                    project_id=str(project.id),
                    epoch=epoch,
                    notification=True,
                    origin=origin,
                )
                model_activity.delay(
                    model_name="issue",
                    model_id=str(copy.id),
                    requested_data=data,
                    current_instance=None,
                    actor_id=actor_id,
                    slug=project.workspace.slug,
                    origin=origin,
                )

        transaction.on_commit(tell)
        if self.gone:
            self._tell_who_left(copies[self.rule.issue_id])

    def _tell_who_left(self, copy):
        project = self.project
        admins = [user_id for user_id, role in self.team.items() if role == 20]
        receivers = [project.project_lead_id] if project.project_lead_id in self.team else admins
        receivers = list(User.objects.filter(pk__in=receivers))
        for person in User.objects.filter(pk__in=self.gone):
            name = person_name(person)
            notify(
                receivers,
                workspace=project.workspace,
                module="projects",
                record=copy,
                text_key="repeating_work.notify.left",
                params={"person": name, "work_item": copy.name},
                url=f"/{project.workspace.slug}/browse/{project.identifier}-{copy.sequence_id}/",
                project_id=project.id,
                email={
                    "subject": f"{copy.name} needs someone new",
                    "heading": f"{copy.name} needs someone new",
                    "body": f"{name} isn't in {project.name} anymore, so the new one came without them. "
                    "Pick someone else, here and on the work item it repeats.",
                    "button": "Open the work item",
                },
            )


class RepeatingWorkCheck(CloseCheck):
    """Work that would keep coming back in a closed project."""

    key = "repeating_work"

    def _rules(self, record):
        if not isinstance(record, Project):
            return RepeatRule.objects.none()
        return running_rules().filter(project=record)

    def count(self, record, reader):
        return self._rules(record).count()

    def url(self, record):
        return f"/{record.workspace.slug}/projects/{record.id}/overview"

    @transaction.atomic
    def resolve(self, record, actor):
        for rule in self._rules(record).select_for_update(of=("self",)):
            rule.paused_at = timezone.now()
            rule.save(update_fields=["paused_at", "updated_at"])
            record_activity(rule, "updated", actor=actor, changes=[Change("paused", False, True)])
