# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""What happens to the plan when a budget is finished, or when one of its lines moves to another budget."""

# Python imports
from datetime import timedelta

# Module imports
from plane.db.models import Booking, BookingDivide
from plane.utils.budget_periods import today_in
from plane.utils.client_portal import person_name
from plane.utils.finishing import FinishCheck
from plane.utils.modules import module_on
from plane.utils.planning.days import team_members
from plane.utils.planning.saver import BookingSaver, end_bookings
from plane.utils.project_team import add_to_project, missing_from


class LineBookings(FinishCheck):
    """Work planned on this budget after its last day. Taking care of it ends what's running, and deletes what's later.

    It has no ``items``: who's booked in a private project stays there.
    """

    key = "bookings"

    @staticmethod
    def _ahead(budget, on):
        return Booking.objects.filter(service__budget=budget, last_day__gt=on)

    def count(self, budget, on):
        return self._ahead(budget, on).count() if module_on(budget.workspace.slug, "planning") else 0

    def url(self, budget):
        project = f"?project={budget.project_id}" if budget.project_id else ""
        return f"/{budget.workspace.slug}/planning/{project}"

    def resolve(self, budget, on, actor):
        end_bookings(self._ahead(budget, on), on, actor=actor)


# A line that moves to a budget of another project


class CantFollow(Exception):
    """Why the bookings of a line can't go along, so the line stays too."""

    def __init__(self, text):
        super().__init__(text)
        self.text = text


def bookings_to_follow(line, target):
    """Those from today on, when the line goes to a budget of another project than theirs."""
    if not target.project_id or not module_on(target.workspace.slug, "planning"):
        return Booking.objects.none()
    ahead = Booking.objects.filter(service=line, last_day__gte=today_in(target.workspace))
    return ahead.exclude(project=target.project_id)


def follow_preview(line, target, *, actor) -> dict:
    """What would go along, and who joins the project by it. Nothing changes. Call it inside a transaction."""
    follower = LineFollower(line, target, actor)
    seen = follower.people_seen()
    added = [user for user in follower.missing if user.id in seen]
    return {
        "bookings": len(follower.moved),
        "people_added": [{"id": str(user.id), "name": person_name(user)} for user in added],
        # Booked in a private project, or on something only others know about
        "others_added": len(follower.missing) - len(added),
    }


def follow_line(line, target, *, actor) -> int:
    """Take the bookings of this line along, and say how many. Call it inside a transaction, with both budgets held.

    ``CantFollow`` comes before anything changes. It isn't in anyone's undo: the line would stay behind.
    """
    follower = LineFollower(line, target, actor)
    if follower.missing:
        add_to_project(target.project, [user.id for user in follower.missing], actor=actor)
    follower.writer.write([*follower.ended, *follower.moved])
    return len(follower.moved)


class LineFollower(BookingSaver):
    """Works out where the bookings of a line go. Nothing is saved here."""

    def __init__(self, line, target, actor):
        super().__init__(actor, target.workspace)
        self.project, self.today = target.project, today_in(target.workspace)
        self.rows = self.writer.lock(bookings_to_follow(line, target))
        # What goes to the other project, and the part of it that was before today
        self.moved, self.ended = [], []
        self._move()
        self.missing = self._who_joins() if self.moved else []

    def people_seen(self) -> set:
        """Whose bookings on this line the person who moves it can open."""
        return {row.user_id for row in map(self.writer.before, self.rows) if self.access.sees(row)}

    def _who_joins(self) -> list:
        """The people who aren't on the other project yet. Someone who left the team stays off it."""
        if self.project.archived_at:
            raise CantFollow(
                f"{self.project.name} is closed, so the bookings of this line can't go there. "
                "Open it again first, or end the bookings."
            )
        people = team_members(self.workspace).filter(member__in={row.user_id for row in self.moved if row.user_id})
        missing = missing_from(self.project, list(people.values_list("member_id", flat=True)))
        if missing and not self.access.can_add_to(self.project.id):
            raise CantFollow(
                f"Some of the people booked on this line aren't on {self.project.name} yet. "
                "Ask someone who runs that project to add them first."
            )
        return missing

    def _move(self) -> None:
        """What's running is cut today. The days before that stay in the project they were for."""
        hours, whole = self._hours([row for row in self.rows if row.first_day < self.today]), []
        for row in self.rows:
            before = [minutes for day, minutes in hours.get(row.id, ()) if day < self.today]
            after = [minutes for day, minutes in hours.get(row.id, ()) if day >= self.today]
            if not before:
                whole.append(row)
            elif after:
                self._cut(row, before, after)
        self._leave_repeats(whole)
        self.moved += whole
        for row in self.moved:
            # The work item is in the project it leaves
            row.project_id, row.issue_id = self.project.id, None

    def _cut(self, row, before, after) -> None:
        row.series = None
        second = self._copy(row, first_day=self.today)
        row.last_day = self.today - timedelta(days=1)
        if row.divide == BookingDivide.TOTAL:
            row.minutes, second.minutes = sum(before), sum(after)
        self.ended.append(row)
        self.moved.append(second)
