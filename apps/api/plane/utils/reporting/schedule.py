# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Reports that are sent every day, week or month: when, to whom, and with whose access."""

# Python imports
from calendar import monthrange
from datetime import date, datetime, timedelta
from datetime import timezone as dt_timezone
from zoneinfo import ZoneInfo

# Django imports
from django.db import transaction
from django.utils import timezone

# Module imports
from plane.app.permissions import ROLE
from plane.db.models import ClientContact, Profile, ReportSchedule, User, WorkspaceMember
from plane.utils.client_portal import person_name
from plane.utils.exception_logger import log_exception
from plane.utils.modules import module_on
from plane.utils.money import Money
from plane.utils.notify import notify
from plane.utils.reporting.answers import is_on_team
from plane.utils.reporting.catalog import SOURCES
from plane.utils.reporting.definition import has_costs
from plane.utils.reporting.mail import send_note, send_report
from plane.utils.reporting.query import Reader

ON, OFF, STOPPED = ReportSchedule.State.ON, ReportSchedule.State.OFF, ReportSchedule.State.STOPPED
AT_ONCE = 100


def next_time(schedule, after):
    """The first time after this one, on the workspace's clock. Nine o'clock stays nine in summer and winter."""
    zone = ZoneInfo(schedule.workspace.timezone)
    day = after.astimezone(zone).date()
    while True:
        if _is_the_day(schedule, day):
            found = datetime.combine(day, schedule.time, tzinfo=zone).astimezone(dt_timezone.utc)
            if found > after:
                return found
        day += timedelta(days=1)


def _is_the_day(schedule, day):
    if schedule.every == ReportSchedule.Every.WEEK:
        return day.weekday() == schedule.weekday
    if schedule.every == ReportSchedule.Every.MONTH:
        return day.day == min(schedule.day, monthrange(day.year, day.month)[1])
    return True


# People outside the team


def contact_companies(workspace):
    """The clients of each contact, by the address they were invited with and the one they sign in with."""
    companies = {}
    contacts = ClientContact.objects.filter(company__workspace=workspace, company__deleted_at__isnull=True)
    for contact in contacts.select_related("company", "user").order_by("company__name"):
        for email in {contact.email, contact.user.email if contact.user else None} - {None, ""}:
            companies.setdefault(email.lower(), {})[str(contact.company_id)] = contact.company.name
    return companies


def outside_problem(emails, definition, workspace):
    """Why this report can't go to one of these addresses, or None when it can."""
    members = WorkspaceMember.objects.filter(workspace=workspace, is_active=True).select_related("member")
    roles = {member.member.email.lower(): member.role for member in members if member.member.email}
    companies = contact_companies(workspace)
    only = _only_client(definition)
    for email in emails:
        if email in roles:
            if roles[email] == ROLE.GUEST.value:
                return f"{email} is a guest here, and guests can't get reports. Take this address out."
            return f"{email} is on your team. Pick them from the list, so they get their own numbers."
        if has_costs(SOURCES[definition["source"]], definition["columns"]):
            return (
                "This report has what your work costs or what you make on it, and that stays in your team. "
                "Take those columns out first."
            )
        if email not in companies:
            continue
        names = " and ".join(companies[email].values())
        if _has_amounts(definition):
            return (
                f"This report has amounts, and {email} is a contact at {names}. "
                "Take the amounts out, or make a client report."
            )
        if definition["source"] == "projects":
            return (
                f"{email} is a contact at {names}. A report about projects can show other clients' work too. "
                "Send one about hours or work items."
            )
        if only not in companies[email]:
            return (
                f"{email} is a contact at {names}. Filter this report to {names} first, "
                "so they can't see other clients' work."
            )
        fields = {*definition["columns"], *definition["groups"], *(row["field"] for row in definition["filters"])}
        if "note" in fields:
            return f"{email} is a contact at {names}. Take the notes out of this report first. They're for your team."
        if definition["source"] == "work_items" and not _is_shared_only(definition):
            return (
                f"{email} is a contact at {names}, and this report can hold work you haven't shared with them. "
                "Add the filter “Shared with the client: Yes” first."
            )
        if definition["source"] == "hours" and "work_item" in fields:
            return (
                f"{email} is a contact at {names}, and this report can name work you haven't shared with them. "
                "Take the work items out of it first."
            )
    return None


def _has_amounts(definition):
    source = SOURCES[definition["source"]]
    return any(source.column(key) and source.column(key).kind == "money" for key in definition["columns"])


def _is_shared_only(definition):
    return any(row["field"] == "is_shared" and row["value"] is True for row in definition["filters"])


def _only_client(definition):
    """The one client a report is about, if there is one."""
    for row in definition["filters"]:
        if row["field"] == "client" and row["op"] == "is" and len(row["value"]) == 1:
            return row["value"][0]
    return None


def agreement(report, emails):
    """What someone says yes to when they send a report outside the team. See ``ReportSchedule.confirmed``."""
    companies = contact_companies(report.workspace)
    return {
        "definition": report.definition(),
        "name": report.name,
        "emails": {email: list(companies.get(email, {}).values()) for email in emails},
    }


def needs_confirming(schedule):
    """Whether the report changed since its owner agreed to send it outside the team."""
    if schedule.state != schedule.State.ON or not schedule.emails:
        return False
    confirmed, report = schedule.confirmed, schedule.report
    return (
        confirmed.get("definition") != report.definition()
        or confirmed.get("name") != report.name
        or not set(schedule.emails) <= set(confirmed.get("emails", {}))
    )


def _former_contact_problem(schedule):
    """Someone was a contact when this was agreed to, and isn't one now."""
    companies = contact_companies(schedule.workspace)
    for email in schedule.emails:
        names = schedule.confirmed["emails"][email]
        if names and email not in companies:
            return (
                f"{email} isn't a contact at {' and '.join(names)} anymore. Take this address out, "
                "or save how it's sent once more if they should still get it."
            )
    return None


def why_not_outside(schedule):
    """Why nothing goes outside the team this time, in words for the owner. None when all is well."""
    if not Money(schedule.owner, schedule.workspace.slug).sees_all:
        return "Only people who see all money can send reports to people outside the team, and you don't anymore."
    if not schedule.confirmed:
        return "Someone turned this on again. Take a look, then save how it's sent once more."
    if needs_confirming(schedule):
        return "Someone changed this report since you set this up. Take a look, then save how it's sent once more."
    problem = outside_problem(schedule.emails, schedule.report.definition(), schedule.workspace)
    return problem or _former_contact_problem(schedule)


# Sending


def due_schedules(now):
    return (
        ReportSchedule.objects.filter(
            state=ON, next_at__lte=now, report__deleted_at__isnull=True, workspace__deleted_at__isnull=True
        )
        .select_related("workspace", "report", "owner")
        .order_by("next_at")
    )


def hand_out_due_reports():
    """Gives every receiver of every due report a job of their own.

    The next time is saved first, so a crash can lose an email and never sends one twice.
    """
    now = timezone.now()
    while True:
        with transaction.atomic():
            # Another worker may be busy with some of these. Those are taken care of
            due = list(due_schedules(now).select_for_update(skip_locked=True, of=("self",))[:AT_ONCE])
            for schedule in due:
                _hand_out(schedule, now)
        if len(due) < AT_ONCE:
            return


def _hand_out(schedule, now):
    from plane.bgtasks.report_task import send_outside_note, send_scheduled_report

    workspace = schedule.workspace
    day = schedule.next_at.astimezone(ZoneInfo(workspace.timezone)).date().isoformat()
    if schedule.owner is None or not is_on_team(schedule.owner, workspace):
        _stop(schedule)
        return
    schedule.next_at = next_time(schedule, now)
    is_used = module_on(workspace.slug, "reports")
    if is_used:
        schedule.last_sent_at = now
    schedule.save(update_fields=["next_at", "last_sent_at", "updated_at"])
    if not is_used:
        return
    receivers = [{"user_id": str(id)} for id in schedule.people.values_list("id", flat=True)]
    problem = _outside_problem_now(schedule)
    if problem:
        transaction.on_commit(lambda: send_outside_note.delay(str(schedule.id), problem))
    else:
        receivers += [{"email": email} for email in schedule.emails]
    for receiver in receivers:
        transaction.on_commit(lambda receiver=receiver: send_scheduled_report.delay(str(schedule.id), day, **receiver))


def _outside_problem_now(schedule):
    try:
        return why_not_outside(schedule) if schedule.emails else None
    except Exception as error:
        # One odd report shouldn't hold up everyone else's
        log_exception(error)
        return "Something went wrong on our side. We'll try again next time."


def _stop(schedule):
    """Nobody's access is behind it anymore. An admin can take over."""
    schedule.state, schedule.stop_reason, schedule.next_at = STOPPED, "owner_left", None
    schedule.save(update_fields=["state", "stop_reason", "next_at", "updated_at"])
    workspace, report = schedule.workspace, schedule.report
    admins = User.objects.filter(
        member_workspace__workspace=workspace, member_workspace__role=ROLE.ADMIN.value, member_workspace__is_active=True
    )
    notify(
        list(admins.filter(is_active=True).distinct()),
        workspace=workspace,
        module="reports",
        record=report,
        text_key="reports.notify.owner_left",
        params={"name": report.name, "person": person_name(schedule.owner)},
        url=f"/{workspace.slug}/reports",
    )


def send_to_one(schedule, day, user=None, email=None):
    """The report for one receiver. Everything is checked again, because it can change in the meantime."""
    workspace = schedule.workspace
    if user:
        if schedule.people.filter(pk=user.pk).exists():
            send_to_user(schedule.report, user, day, schedule.format, skips_empty=schedule.skips_empty)
        return
    owner = schedule.owner
    if owner is None or email not in schedule.emails or not is_on_team(owner, workspace) or why_not_outside(schedule):
        return
    _send(schedule.report, owner, day, email, schedule.format, is_outside=True, skips_empty=schedule.skips_empty)


def send_to_user(report, user, day, format, *, skips_empty):
    """With their own access, so two people can get different numbers."""
    if is_on_team(user, report.workspace):
        _send(report, user, day, user.email, format, is_outside=False, skips_empty=skips_empty)


def _send(report, user, day, to, format, *, is_outside, skips_empty):
    week_start = Profile.objects.filter(user=user).values_list("start_of_the_week", flat=True).first()
    with timezone.override(user.user_timezone):
        send_report(
            report.definition(),
            Reader(user, report.workspace, date.fromisoformat(day), week_start or 0, is_outside=is_outside),
            name=report.name,
            to=to,
            format=format,
            url=report_url(report),
            is_outside=is_outside,
            skips_empty=skips_empty,
        )


def send_problem(schedule, problem):
    """Tells the owner why people outside the team didn't get it."""
    send_note(
        schedule.owner.email,
        schedule.workspace,
        subject=f"We didn't send this outside your team: {schedule.report.name}",
        heading=f"{schedule.report.name} didn't go outside your team",
        body=problem,
        button="Open the report",
        url=report_url(schedule.report),
    )


def report_url(report):
    return f"/{report.workspace.slug}/reports/{report.id}"
