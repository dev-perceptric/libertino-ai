# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Weeks of hours that need a yes."""

# Django imports
from django.db.models import Q

# Module imports
from plane.db.models import TimeWeek, WorkspaceMember
from plane.utils.approvals import Approvers
from plane.utils.automations.dates import as_day
from plane.utils.automations.languages import short_date
from plane.utils.automations.parts.base import About, Field, Trigger, Word
from plane.utils.client_portal import person_name


class TimeWeekAbout(About):
    key = "time_week"
    module = "time"
    has_project = False
    roles = ("person", "workspace_admins")
    actions = ("tell", "make_work_item")
    fields = [
        Field("person", "ids", "user_id", of="person", show=lambda week, ctx: person_name(week.user)),
        Field("first_day", "date", "first_day", show=lambda week, ctx: as_day(week.first_day)),
    ]
    words = [
        Word("person", lambda week, ctx: person_name(week.user)),
        Word("first_day", lambda week, ctx: short_date(week.first_day, ctx.language)),
    ]

    def base(self, slug):
        return TimeWeek.objects.filter(workspace__slug=slug).select_related("user", "workspace")

    def rows(self, user, slug):
        return TimeWeek.readable_by(user, slug).select_related("user", "workspace")

    def in_projects(self, rows, project_ids):
        """A week has hours of any project, so a rule for some projects isn't about weeks."""
        return rows.none()

    def project(self, week):
        return None

    def project_ids(self, week):
        return set()

    def name(self, week):
        return f"{person_name(week.user)}, {as_day(week.first_day)}"

    def url(self, week, slug):
        return f"/{slug}/time/weeks/{week.id}/"

    def search(self, rows, text):
        names = WorkspaceMember.objects.filter(
            Q(member__first_name__icontains=text) | Q(member__last_name__icontains=text)
        )
        return rows.filter(user_id__in=names.values("member_id"))

    def readers(self, week, user_ids, slug):
        """As ``TimeWeek.readable_by``, for many people at once."""
        team = Approvers(slug)
        admins = {admin.id for admin in team.admins}
        people = [member.member for key, member in team.members.items() if str(key) in set(map(str, user_ids))]
        return {
            person.id
            for person in people
            if person.id == week.user_id or person.id in admins or team.manages(person, week.user_id)
        }


abouts = [TimeWeekAbout()]
triggers = [
    Trigger("time_week.sent", "time_week", listens=(("time_week", "sent"),)),
    Trigger("time_week.approved", "time_week", listens=(("time_week", "approved"),)),
]
recipes = []
