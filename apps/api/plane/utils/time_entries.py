# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Where time belongs: its project, its work item and whose it is. And who hears when someone else changes it."""

# Python imports
from dataclasses import replace

# Third party imports
from rest_framework.exceptions import PermissionDenied

# Module imports
from plane.app.permissions import ROLE
from plane.db.models import EntrySource, Issue, Project, WorkspaceMember
from plane.db.models.time_tracking import hold_project
from plane.utils.activity import Change, changes_between, record_activity
from plane.utils.api import person_ref
from plane.utils.client_portal import person_name
from plane.utils.notify import notify
from plane.utils.reporting.words import duration
from plane.utils.time_errors import refuse
from plane.utils.time_tracking import team_project_ids, work_item_label
from plane.utils.time_weeks import week_of

# What says where an entry belongs
PLACE = {"project_id", "issue_id", "user_id"}
CLOSED_PROJECT = "This project is closed. Pick another one."
NOT_ON_THE_TEAM = "Pick someone from this project's team."


def place(entry, data, *, caller, slug, is_admin, admin_of, can_move=False) -> bool:
    """Set the project, the work item with its label, and the person, and check each. Answers whether the project or
    the work item changed.

    ``admin_of`` are the projects the caller runs. ``is_admin`` is for the whole workspace. ``can_move``: they can
    also put someone else's hours in any project they're in themselves.
    """
    is_new = entry._state.adding
    old_place, old_project_id, old_user_id = (entry.project_id, entry.issue_id), entry.project_id, entry.user_id
    _set_work(entry, data, caller, slug, is_admin)
    if entry.project_id is None:
        refuse("Pick a project, so these hours count somewhere.", field="project_id")
    is_elsewhere = entry.project_id != old_project_id
    # A timer that ran while the project was closed can still be saved
    is_picked = is_elsewhere or (is_new and entry.source != EntrySource.TIMER)
    if is_picked and entry.project.archived_at:
        refuse(CLOSED_PROJECT, field="project_id")

    user_id = data.get("user_id") or entry.user_id
    is_handed_over = user_id != old_user_id
    if is_handed_over or is_elsewhere or (is_new and PLACE & set(data)):
        can_choose = is_admin or entry.project_id in admin_of or (can_move and not is_handed_over)
        if user_id != caller.id and not can_choose:
            raise PermissionDenied("Only admins of this project can log time for someone else.")
        person = on_the_team(user_id, entry.project_id, slug)
        if person is None and user_id == caller.id:
            refuse("You're not on the team of this project. Join it first, or pick another one.", field="project_id")
        if person is None:
            refuse(NOT_ON_THE_TEAM, field="user_id")
        entry.user = person
    if is_elsewhere and not is_new:
        # New time does this itself when it's saved
        hold_project(entry.project_id)
    return (entry.project_id, entry.issue_id) != old_place


def _set_work(entry, data, caller, slug, is_admin):
    issue_id, project_id = data.get("issue_id"), data.get("project_id")
    is_elsewhere = project_id is not None and project_id != entry.project_id
    if not is_elsewhere and (issue_id is None or issue_id == entry.issue_id):
        # The label of a deleted work item stays. That entry has no work item to take away
        if "issue_id" in data and issue_id is None and entry.issue and entry.issue.deleted_at is None:
            entry.issue, entry.work_item = None, ""
        return
    # Anything else isn't there for them
    projects = Project.objects.filter(workspace__slug=slug)
    if not is_admin:
        projects = projects.filter(id__in=team_project_ids(caller, slug))
    if project_id is not None:
        projects = projects.filter(id=project_id)
    if issue_id is None:
        entry.project, entry.issue, entry.work_item = projects.select_related("workspace").get(), None, ""
        return
    entry.issue = Issue.objects.select_related("project__workspace").get(pk=issue_id, project__in=projects)
    entry.project, entry.work_item = entry.issue.project, work_item_label(entry.issue)


def on_the_team(user_id, project_id, slug):
    """This person, if they're on the team of the workspace and of the project."""
    member = (
        WorkspaceMember.objects.filter(
            workspace__slug=slug,
            member_id=user_id,
            role__gte=ROLE.MEMBER.value,
            is_active=True,
            member__is_active=True,
        )
        .select_related("member")
        .first()
    )
    return member.member if member and project_id in team_project_ids(member.member, slug) else None


def billed_after(entry, data, old_minutes, old_billed, *, can_bill) -> int:
    """What the client is billed: the same as the hours worked, until someone who may changes it."""
    is_custom = old_billed is not None and old_billed not in (0, old_minutes)
    billed = old_billed if is_custom or old_billed == 0 else entry.minutes
    if data.get("is_billable") and not billed:
        billed = entry.minutes
    billed = data.get("billable_minutes", billed)
    if data.get("is_billable") is False:
        billed = 0
    is_choice = billed not in (0, entry.minutes) or is_custom
    if is_choice and billed != old_billed and not can_bill:
        raise PermissionDenied("Ask an admin to change the billed hours.")
    return billed


def entry_values(entry) -> dict:
    """An entry as its history shows it."""
    line = entry.service
    return {
        "date": entry.date,
        "minutes": entry.minutes,
        "billable_minutes": entry.billable_minutes,
        "person": person_ref(entry.user),
        "project": {"id": str(entry.project_id), "name": entry.project.name} if entry.project_id else None,
        "work_item": {"id": str(entry.issue_id) if entry.issue_id else None, "name": entry.work_item}
        if entry.work_item
        else None,
        "line": {"id": str(line.id), "name": line.name} if line else None,
    }


def _placed(change, before, after):
    """A work item and a line also say which project the time was in. Who isn't in there doesn't read their name,
    see ``TimeEntry.hides_from``."""

    def within(value, values):
        return {**value, "project_id": values["project"]["id"]} if value and values["project"] else value

    if change.field not in ("work_item", "line"):
        return change
    return replace(change, old=within(change.old, before), new=within(change.new, after))


def record_entry(entry, before: dict | None, *, actor, is_other_note=False) -> bool:
    """Write new or changed time in its history. ``before`` are the old values, None for new time. Answers whether
    there was something to write.

    What a note says is for the team only, so the history just says that it changed.
    """
    if before is None:
        record_activity(entry, "created", actor=actor)
        return True
    after = entry_values(entry)
    changes = [_placed(change, before, after) for change in changes_between(before, after)]
    if is_other_note:
        changes.append(Change("note", "", ""))
    record_activity(entry, "updated", actor=actor, changes=changes)
    return bool(changes)


def told_values(entry) -> dict:
    """What a message says about an entry, and where it belongs."""
    return {
        "minutes": entry.minutes,
        "date": entry.date,
        "what": entry.work_item or entry.note or (entry.project.name if entry.project_id else ""),
        "project_id": entry.project_id,
    }


def tell_person(entry, what: str, *, actor, person=None, values=None) -> None:
    """Tell someone what happened to their time. Nobody hears about what they did themselves.

    ``what`` is ``added``, ``changed`` or ``removed``. ``person`` is whose time it was, when that changed, and
    ``values`` are its ``told_values`` from then.
    """
    values = values or told_values(entry)
    person = person or entry.user
    if person.id == actor.id:
        return
    workspace = entry.workspace
    first_day, _ = week_of(values["date"], workspace)
    notify(
        [person],
        workspace=workspace,
        module="time",
        record=entry,
        text_key=f"time_weeks.notify.{what}",
        params={
            "name": person_name(actor),
            "hours": duration(values["minutes"]),
            "date": values["date"].isoformat(),
            "what": values["what"],
        },
        url=f"/{workspace.slug}/time/?week={first_day}",
        actor=actor,
        project_id=values["project_id"],
    )
