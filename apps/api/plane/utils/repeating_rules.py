# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Making and changing the rules of repeating work, and listing them."""

# Django imports
from django.db import IntegrityError, transaction
from django.db.models import Case, F, Q, Value, When
from django.utils import timezone

# Module imports
from plane.db.models import RepeatedWorkItem, RepeatRule
from plane.utils.activity import changes_between, record_activity
from plane.utils.client_portal import person_name
from plane.utils.repeating_work import date_after_last, dates_from, day_in, first_fit, project_today, running_rules

FIELDS = (
    "unit",
    "every",
    "weekdays",
    "month_day",
    "next_date",
    "ends_on",
    "waits_for_last",
    "copies",
    "due_after",
)
RHYTHM = ("unit", "every", "weekdays", "month_day", "next_date")
WRONG = "Something in this rule isn't right. Check it and try again."
PAST = "Pick today or a later day."


class RuleError(Exception):
    """Something the person can fix. The message is safe to show."""

    def __init__(self, message, field=None, status_code=400):
        super().__init__(message)
        self.payload = {"error": message, **({"field": field} if field else {})}
        self.status_code = status_code


def _check_rhythm(rule):
    """Days belong to weeks and a day of the month to months and years. The other one is emptied."""
    if rule.unit == RepeatRule.Unit.WEEK:
        rule.month_day = None
        if not rule.weekdays:
            raise RuleError("Pick at least one day.", "weekdays")
        return
    rule.weekdays = []
    if rule.unit == RepeatRule.Unit.DAY:
        rule.month_day = None
    elif not rule.month_day:
        raise RuleError(WRONG, "month_day")


def _start_from(rule, wish, first=None):
    rule.starts_on = rule.next_date = first_fit(rule, wish, first)
    if rule.next_date is None:
        raise RuleError(PAST, "next_date")


def _check_end(rule):
    if rule.ends_on and (rule.next_date is None or rule.ends_on < rule.next_date):
        raise RuleError("The end has to be after the next date.", "ends_on")


def set_up_rule(rule, data):
    """Fill a new rule, or one that's only there to show its dates. ``next_date`` is a wish."""
    for field in FIELDS:
        if field in data:
            setattr(rule, field, data[field])
    _check_rhythm(rule)
    if data["next_date"] < project_today(rule.project):
        raise RuleError(PAST, "next_date")
    _start_from(rule, data["next_date"])
    _check_end(rule)
    return rule


def next_dates(rule, limit=3):
    return [day for day, _ in zip(dates_from(rule, rule.starts_on), range(limit))]


def already_repeats(issue):
    return RepeatRule.objects.filter(issue=issue).exists()


def add_rule(project, issue, data, *, actor):
    rule = set_up_rule(RepeatRule(project=project, issue=issue), data)
    taken = RuleError("This work item already repeats. Change that rule instead.", status_code=409)
    if already_repeats(issue):
        raise taken
    try:
        with transaction.atomic():
            rule.save()
            record_activity(rule, "created", actor=actor)
    except IntegrityError:
        # Someone else added one just now
        raise taken
    return rule


def _facts(rule):
    return {**{field: getattr(rule, field) for field in FIELDS}, "paused": rule.paused_at is not None}


def _go_on(rule):
    """The next date from today on. What passed while it stood still is skipped, and so is what it made already."""
    first = max(project_today(rule.project), date_after_last(rule) or rule.starts_on)
    rule.next_date = next(dates_from(rule, first), None)


@transaction.atomic
def skip_archived_time(project, archived_at):
    """What a project missed while it was archived doesn't pile up. Call this right after restoring it."""
    today, since = project_today(project), day_in(project, archived_at)
    rules = running_rules().filter(project=project, next_date__lt=today).select_related("project")
    for rule in rules.select_for_update(of=("self",)):
        # This one waited for the last one already, and makes a single copy once that's done
        if rule.waits_for_last and rule.next_date < since:
            continue
        _go_on(rule)
        # Without save(), because nobody changed the rule
        RepeatRule.objects.filter(pk=rule.pk).update(next_date=rule.next_date)


def _apply(rule, data):
    """Put new answers into a rule. Without a new ``next_date`` it keeps its own, also one that passed."""
    before = _facts(rule)
    # A form can send everything back, so only what's different counts
    new = {field: data[field] for field in FIELDS if field in data and data[field] != before[field]}
    for field, value in new.items():
        setattr(rule, field, value)
    today = project_today(rule.project)
    if new.keys() & set(RHYTHM):
        _check_rhythm(rule)
        if "next_date" in new and (new["next_date"] is None or new["next_date"] < today):
            raise RuleError(PAST, "next_date")
        wish = rule.next_date or today
        _start_from(rule, max(wish, today) if "unit" in new else wish, today)
        _check_end(rule)
    elif "ends_on" in new:
        if rule.next_date is None:
            _go_on(rule)
        _check_end(rule)


def dates_after_change(rule, data, limit=3):
    """The next dates a rule would have with these answers. It isn't saved."""
    _apply(rule, data)
    if rule.next_date is None:
        return []
    first = max(rule.next_date, project_today(rule.project))
    return [day for day, _ in zip(dates_from(rule, first), range(limit))]


@transaction.atomic
def change_rule(rule_id, data, *, actor):
    rule = RepeatRule.objects.select_for_update(of=("self",)).select_related("project").get(pk=rule_id)
    before = _facts(rule)
    _apply(rule, data)
    if data.get("paused") is True and not rule.paused_at:
        rule.paused_at = timezone.now()
    elif data.get("paused") is False and rule.paused_at:
        rule.paused_at = None
        _go_on(rule)
    rule.save()
    changes = changes_between(before, _facts(rule))
    if changes:
        record_activity(rule, "updated", actor=actor, changes=changes)
    return rule


def start_again(project, rule_ids, *, actor):
    """Go on with rules that were paused when their project closed. What passed in the meantime is skipped."""
    paused = RepeatRule.objects.filter(project=project, id__in=rule_ids, paused_at__isnull=False)
    for rule_id in paused.values_list("id", flat=True):
        change_rule(rule_id, {"paused": False}, actor=actor)


@transaction.atomic
def remove_rule(rule, *, actor):
    record_activity(rule, "deleted", actor=actor)
    rule.delete()


def sorted_rules(rules):
    """Running first by next date, then paused, then those whose work item is gone, then those that ended."""
    return rules.annotate(
        rank=Case(
            When(Q(issue__isnull=True) | Q(issue__deleted_at__isnull=False), then=Value(2)),
            When(paused_at__isnull=False, then=Value(1)),
            When(next_date__isnull=True, then=Value(3)),
            default=Value(0),
        )
    ).order_by("rank", F("next_date").asc(nulls_last=True), "created_at", "id")


def _state(rule):
    if rule.issue is None or rule.issue.deleted_at:
        return "stopped"
    if rule.paused_at:
        return "paused"
    return "running" if rule.next_date else "ended"


def rules_data(rules):
    """Expects the work item and the maker to be loaded with the rules."""
    made = (
        RepeatedWorkItem.objects.filter(rule__in=rules, issue__isnull=False, issue__deleted_at__isnull=True)
        .order_by("rule_id", "-date")
        .distinct("rule_id")
        .select_related("issue")
    )
    last = {row.rule_id: row for row in made}
    return [_rule_data(rule, last.get(rule.id)) for rule in rules]


def made_from(rules, issue_id):
    """The repeating work item this one is a copy of. None if it's no copy, or if the original is gone."""
    row = (
        RepeatedWorkItem.objects.filter(rule__in=rules, issue_id=issue_id, rule__issue__deleted_at__isnull=True)
        .select_related("rule__issue")
        .first()
    )
    issue = row and row.rule.issue
    return {"id": str(issue.id), "name": issue.name, "sequence_id": issue.sequence_id} if issue else None


def _rule_data(rule, last):
    state = _state(rule)
    issue = None if state == "stopped" else rule.issue
    return {
        "id": str(rule.id),
        "name": issue.name if issue else last.issue.name if last else "",
        "work_item": {
            "id": str(issue.id),
            "name": issue.name,
            "sequence_id": issue.sequence_id,
            "archived": issue.archived_at is not None,
        }
        if issue
        else None,
        **{field: getattr(rule, field) for field in FIELDS},
        "state": state,
        "last": {"id": str(last.issue_id), "date": last.date, "sequence_id": last.issue.sequence_id} if last else None,
        "created_by": person_name(rule.created_by) if rule.created_by else None,
    }
