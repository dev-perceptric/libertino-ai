# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Everything someone can do with bookings: who may do it, what makes sense, who joins a project by it, and undo.

A change is saved whole or not at all. The order is always the same: lock the bookings, check that they're still what
the person saw, check their access before and after the change, check the values, add people to the project, write.
"""

# Python imports
from collections import Counter, defaultdict
from dataclasses import dataclass, field
from datetime import date, timedelta
from uuid import UUID, uuid4

# Third party imports
from dateutil.relativedelta import relativedelta

# Django imports
from django.db import transaction
from django.db.models import Count, Q

# Module imports
from plane.db.models import Booking, BookingDivide, Issue, Placeholder, PlanChange, WorkspaceMember
from plane.utils.client_portal import person_name
from plane.utils.deleted import came_back, note_deleted
from plane.utils.planning.access import PlanAccess
from plane.utils.planning.days import booking_days, calendar_for, team_members
from plane.utils.planning.errors import BookingError
from plane.utils.planning.lines import BookingLines, still_open
from plane.utils.planning.undo import is_same, keep_change, restore, snapshot
from plane.utils.planning.repeats import occurrences
from plane.utils.planning.writer import CONTENT, Writer, differs
from plane.utils.project_team import add_to_project, missing_from
from plane.utils.time_tracking import MAX_MINUTES

NO_PERSON = "Pick who you're booking."
NOT_ON_THE_TEAM = "Pick someone from your team."
WRONG_WORK_ITEM = "Pick a work item from this project."
WRONG_LINE = "Pick a line that's still open for this client."
CLOSED = "This project is closed. Pick another one."
NO_HOURS = "Fill in the hours."
TOO_LONG_A_DAY = "A day has at most 24 hours."
ONLY_YOURS = "You can only change bookings on projects you run."
SWITCHED_OFF = "Ask an admin to turn on booking yourself."
SPLIT_DAY = "Pick a day after the first one, up to the last."
MAX_BOOKINGS = 200
TOO_MANY = f"Pick up to {MAX_BOOKINGS} bookings at a time."
# Which ones of a repeat change
SCOPES = ONE, LATER, ALL = "one", "later", "all"
# When one of these changes on a booking, the others of its repeat get all of the group. Each other field is on its own
GROUPS = (("user_id", "placeholder_id"), ("project_id", "issue_id", "service_id"), ("divide", "minutes"))
TOGETHER = (
    *GROUPS,
    *(
        (name,)
        for name in CONTENT
        if name not in {"first_day", "last_day", *(name for group in GROUPS for name in group)}
    ),
)
# Changing one of these is planning again, so the person, the project and the hours are checked again
PLANNED = ("project_id", "user_id", "placeholder_id", "first_day", "last_day", "divide", "minutes")


@dataclass
class Saved:
    """What a change did. ``left_out`` counts what it couldn't do, such as repeats on days off."""

    bookings: list[Booking] = field(default_factory=list)
    removed: list[UUID] = field(default_factory=list)
    left_out: int = 0


def names_of(names: list[str]) -> str:
    return " and ".join(filter(None, [", ".join(names[:-1]), names[-1]]))


def _gone():
    return BookingError("This booking isn't there anymore. We've loaded the plan again.", 409, code="gone")


def _changed(booking):
    who = booking.updated_by or booking.created_by
    name = person_name(who) or "Someone"
    return BookingError(f"{name} changed this booking a moment ago. We've loaded it again.", 409, code="changed")


class BookingSaver:
    def __init__(self, user, workspace, *, source="app", depth=0):
        self.user, self.workspace = user, workspace
        self.access = PlanAccess(user, workspace)
        self.writer = Writer(workspace, user, source=source, depth=depth)
        self.lines = BookingLines(user, workspace.slug)

    # What people do

    @transaction.atomic
    def create(self, values: dict, *, user_ids=(), placeholder_ids=(), repeat=None, add_people=False) -> Saved:
        """Book these people and placeholders. Each gets their own booking, and their own repeat."""
        self._look_up({**values, "user_ids": user_ids, "placeholder_ids": placeholder_ids})
        who = [
            *({"user_id": user_id} for user_id in dict.fromkeys(user_ids)),
            *({"placeholder_id": placeholder_id} for placeholder_id in dict.fromkeys(placeholder_ids)),
        ]
        if not who:
            raise BookingError(NO_PERSON)
        bookings = [Booking(workspace=self.workspace) for _ in who]
        for booking, person in zip(bookings, who):
            self._set(booking, {**values, **person})
        self._give_line(bookings, is_picked="service_id" not in values)
        self._check(bookings, add_people)
        if not repeat:
            return self._write("book", bookings)
        copies, left_out = self._repeat(bookings, repeat)
        return self._write("repeat", [*bookings, *copies], left_out=left_out)

    @transaction.atomic
    def change(
        self, booking_id: UUID, version: UUID, values: dict, *, scope="one", repeat=None, add_people=False
    ) -> Saved:
        """Change one booking, or also the others of its repeat. Those get only what changed on this one."""
        target, *others = rows = self._pick_repeat(booking_id, version, scope)
        self._allow(rows)
        if repeat and target.series:
            raise BookingError("This booking repeats already.")
        # The line it has already is fine, also when this person can't open the budget
        is_same_line = values.get("service_id") == target.service_id
        self._look_up({name: value for name, value in values.items() if name != "service_id" or not is_same_line})
        self._set(target, values)
        if "service_id" not in values:
            self._pick_line_again(target)
        self._check_line(target)
        if not repeat and not differs(self.writer.before(target), target):
            return Saved([target])
        self._follow(target, others)
        self._check([target], add_people)
        if repeat:
            copies, left_out = self._repeat([target], repeat)
            return self._write("repeat", [target, *copies], left_out=left_out)
        if scope != ALL:
            series = uuid4() if scope == LATER and target.series else None
            for row in rows:
                row.series = series
        planned = [row for row in others if differs(self.writer.before(row), row, PLANNED)]
        _, idle = self._with_hours(planned)
        kept = [row for row in others if row not in idle]
        self._check(kept, add_people)
        return self._write("change", [target, *kept], removed=idle, left_out=len(idle))

    @transaction.atomic
    def delete(self, booking_id: UUID, version: UUID, *, scope="one") -> Saved:
        rows = self._pick_repeat(booking_id, version, scope)
        self._allow(rows)
        return self._delete(rows)

    @transaction.atomic
    def move(self, picked: list[tuple[UUID, UUID]], days: int) -> Saved:
        """Earlier or later, by whole days."""
        rows = self._pick(picked)
        for row in rows:
            row.first_day += timedelta(days=days)
            row.last_day += timedelta(days=days)
        self._leave_repeats(rows)
        self._check(rows)
        return self._write("move", rows)

    @transaction.atomic
    def hand_over(self, picked, *, user_id=None, placeholder_id=None, add_people=False) -> Saved:
        """Give these to someone else. The days stay, and the hours follow the room of whoever gets them."""
        rows = self._pick(picked)
        self._look_up_one(user_id, placeholder_id)
        self._give(rows, user_id, placeholder_id)
        self._leave_repeats(rows)
        self._check(rows, add_people)
        return self._write("hand_over", rows)

    @transaction.atomic
    def hand_over_all(self, from_placeholder_id: UUID, *, user_id=None, placeholder_id=None, add_people=False) -> Saved:
        """Give everything a placeholder has to someone. What falls on days off only stays where it is."""
        rows = self.writer.lock(self.access.bookings().filter(placeholder_id=from_placeholder_id))
        self._look_up_one(user_id, placeholder_id)
        [placeholder] = self._look_up({"placeholder_ids": [from_placeholder_id]})
        if not rows:
            raise BookingError(f"{placeholder.name} has no bookings to hand over.")
        self._allow(rows)
        self._give(rows, user_id, placeholder_id)
        self._check_team(rows)
        kept, idle = self._with_hours(rows)
        self._leave_repeats(kept)
        self._check(kept or rows, add_people)
        return self._write("hand_over", kept, left_out=len(idle))

    @transaction.atomic
    def delete_many(self, picked) -> Saved:
        rows = self._pick(picked)
        self._allow(rows)
        return self._delete(rows)

    def _delete(self, rows) -> Saved:
        saved = self._write("delete", removed=rows)
        note_deleted(rows, by=self.user)
        return saved

    @transaction.atomic
    def restore(self, booking_id: UUID) -> Saved:
        """Bring back one that was deleted, if it could still be booked like that. It's on its own from now on."""
        rows = self.writer.lock(self.access.deleted_bookings().filter(id=booking_id))
        if not rows:
            raise _gone()
        [booking] = rows
        booking.deleted_at = booking.series = None
        self._look_again(rows)
        if booking.service_id not in still_open({booking.service_id}):
            booking.service_id = None
        if booking.issue_id and (booking.issue.deleted_at or booking.issue.project_id != booking.project_id):
            booking.issue_id = None
        self._check(rows)
        self._check_values(rows)
        if booking.user_id and missing_from(booking.project, [booking.user_id]):
            raise BookingError(
                f"{person_name(booking.user)} isn't on {booking.project.name} anymore. Add them there first."
            )
        self.writer.write(rows, verb="restored")
        came_back(Booking.RECORD_TYPE, [booking.id])
        return Saved(rows)

    @transaction.atomic
    def split(self, picked, on: date) -> Saved:
        """In two, where the second part starts on this day. No day gets other hours by it."""
        [row] = self._pick(picked)
        if not row.first_day < on <= row.last_day:
            raise BookingError(SPLIT_DAY)
        hours = self._hours([row])[row.id]
        row.series = None
        second = self._copy(row, first_day=on)
        row.last_day = on - timedelta(days=1)
        if row.divide == BookingDivide.TOTAL:
            # A part without hours keeps them all here, and is refused below for having no working day
            row.minutes = sum(minutes for day, minutes in hours if day < on) or row.minutes
            second.minutes = sum(minutes for day, minutes in hours if day >= on) or second.minutes
        self._check([row, second])
        return self._write("split", [row, second])

    @transaction.atomic
    def copy_week(self, *, first_day: date, user_id=None, placeholder_id=None, add_people=False) -> Saved:
        """Copy what someone has in these seven days to the next seven.

        Left out and counted: bookings that run or repeat into the next week already, those that would fall on days
        off, and those of closed projects.
        """
        self._look_up_one(user_id, placeholder_id)
        last_day, week = first_day + timedelta(days=6), timedelta(days=7)
        found = self.access.bookings().filter(
            user_id=user_id, placeholder_id=placeholder_id, first_day__lte=last_day, last_day__gte=first_day
        )
        rows = list(found.order_by("first_day", "created_at"))
        if not rows:
            raise BookingError("There's nothing to copy in this week.")
        self.writer.attach(rows)
        allowed = [row for row in rows if self.access.can_book(row.project_id, row.user_id)]
        if not allowed:
            self._allow(rows)
        self._check_team(allowed)
        next_week = Booking.objects.filter(first_day__lte=last_day + week, last_day__gt=last_day)
        repeated = set(next_week.filter(series__in={row.series for row in allowed}).values_list("series", flat=True))
        inside = [
            row
            for row in allowed
            if row.last_day <= last_day and row.series not in repeated and row.project.archived_at is None
        ]
        hours, copies = self._hours(inside), []
        for row in inside:
            minutes = sum(amount for day, amount in hours[row.id] if day >= first_day)
            if minutes:
                days = {"first_day": max(row.first_day, first_day) + week, "last_day": row.last_day + week}
                copies.append(self._copy(row, **days))
                if row.divide == BookingDivide.TOTAL:
                    copies[-1].minutes = minutes
        kept = self._that_fit(copies)
        self._check(kept, add_people)
        return self._write("copy_week", kept, left_out=len(allowed) - len(inside) + len(copies) - len(kept))

    @transaction.atomic
    def undo(self, change_id: UUID) -> Saved:
        """Put back what this person changed last. People who joined a project by it stay there."""
        change = self._last_change(change_id)
        after = {UUID(row["id"]): row for row in change.after}
        rows = self.writer.lock(Booking.all_objects.filter(workspace=self.workspace, id__in=after))
        if len(rows) < len(after) or not all(is_same(row, after[row.id]) for row in rows):
            raise BookingError("Someone changed these bookings since, so this can't be undone.", 409)
        self._allow_undo(rows)
        before = {UUID(row["id"]): row for row in change.before}
        restored, removed = [row for row in rows if row.id in before], [row for row in rows if row.id not in before]
        for row in restored:
            restore(row, before[row.id])
        self._look_again(restored)
        self._allow_undo(restored)
        self.writer.write(restored, removed, keep_stamps=True)
        came_back(Booking.RECORD_TYPE, [row.id for row in restored])
        change.delete(soft=False)
        return Saved(restored, [row.id for row in removed])

    # Finding

    def _last_change(self, change_id) -> PlanChange:
        found = PlanChange.objects.filter(workspace=self.workspace, id=change_id)
        if found.exclude(user=self.user).exists():
            raise BookingError("There's nothing here that you can undo.", 404)
        own = PlanChange.objects.filter(workspace=self.workspace, user=self.user)
        # Locked, so a double click undoes one thing
        last = own.select_for_update(of=("self",)).order_by("-created_at").first()
        if last and last.id == change_id:
            return last
        if last and found.exists():
            raise BookingError("You changed something else after that. Undo that first.", 409)
        raise BookingError("There's nothing to undo.", 409)

    def _look_again(self, bookings) -> None:
        """What a booking pointed to before can be closed or gone by now."""
        self.writer.attach(bookings)
        ids = {row.placeholder_id for row in bookings if row.placeholder_id}
        rows = Placeholder.objects.select_for_update(no_key=True).filter(id__in=ids).order_by("id")
        there = {row.id for row in rows}
        for row in bookings:
            if row.placeholder_id and row.placeholder_id not in there:
                raise BookingError(f"{row.placeholder.name} isn't there anymore, so this can't be undone.", 409)
            if row.project.deleted_at:
                raise BookingError("This project isn't there anymore, so this can't be undone.", 409)
            if row.project.archived_at:
                raise BookingError(CLOSED)
        back = [row for row in bookings if row.service_id and row.service_id != self.writer.before(row).service_id]
        there = still_open({row.service_id for row in back})
        for row in back:
            if row.service_id not in there:
                row.service_id = None

    def _pick(self, picked: list[tuple[UUID, UUID]]) -> list[Booking]:
        """The bookings someone picked, locked, in their order. They have to be what that person saw."""
        versions = dict(picked)
        rows = {row.id: row for row in self.writer.lock(self.access.bookings().filter(id__in=versions))}
        return [self._as_seen(rows, booking_id, version) for booking_id, version in versions.items()]

    def _pick_repeat(self, booking_id, version, scope) -> list[Booking]:
        """The booking someone picked, first, and the others of its repeat that go along."""
        seen = self.access.bookings().filter(id=booking_id).values("series", "first_day").first()
        if scope == ONE or seen is None or seen["series"] is None:
            return self._pick([(booking_id, version)])
        others = Q(series=seen["series"])
        if scope == LATER:
            others &= Q(first_day__gte=seen["first_day"])
        rows = {row.id: row for row in self.writer.lock(self.access.bookings().filter(Q(id=booking_id) | others))}
        target = self._as_seen(rows, booking_id, version)
        return [target, *sorted(rows.values(), key=lambda row: row.first_day)]

    def _as_seen(self, rows, booking_id, version) -> Booking:
        """Take the booking out of these, if it's still what the person saw."""
        booking = rows.pop(booking_id, None)
        if booking is None:
            raise self._missing(booking_id)
        if booking.stamp != version:
            raise _changed(booking)
        return booking

    def _missing(self, booking_id):
        """Deleted a moment ago, or nothing this person may know about."""
        row = Booking.all_objects.filter(workspace=self.workspace, id=booking_id).select_related("project").first()
        if row and self.access.sees(row):
            return _gone()
        return BookingError("There's no booking here that you can open.", 404)

    def _look_up(self, values: dict) -> list[Placeholder]:
        """Find everything these ids point to. What's elsewhere or hidden from this person isn't there: 404.

        Returns the placeholders, which are held until the end, so nobody deletes them in the meantime.
        """
        if project_id := values.get("project_id"):
            project = self.access.projects().filter(id=project_id).first()
            if project is None:
                raise BookingError("There's no project here that you can open.", 404)
            self.writer.remember(project)
        user_ids = set(filter(None, [values.get("user_id"), *values.get("user_ids", ())]))
        if user_ids:
            members = WorkspaceMember.objects.filter(workspace=self.workspace, member_id__in=user_ids)
            if user_ids - set(members.values_list("member_id", flat=True)):
                raise BookingError("This person isn't in your workspace.", 404)
        if issue_id := values.get("issue_id"):
            rows = Issue.objects.filter(workspace=self.workspace, project__in=self.access.projects())
            issue = rows.filter(id=issue_id).select_related("project").first()
            if issue is None:
                raise BookingError("There's no work item here that you can open.", 404)
            self.writer.remember(issue)
        if line_id := values.get("service_id"):
            line = self.lines.find(line_id)
            if line is None:
                raise BookingError("There's no budget line here that you can open.", 404)
            self.writer.remember(line)
        placeholder_ids = set(filter(None, [values.get("placeholder_id"), *values.get("placeholder_ids", ())]))
        if not placeholder_ids:
            return []
        rows = Placeholder.objects.select_for_update(no_key=True).filter(workspace=self.workspace)
        placeholders = list(rows.filter(id__in=placeholder_ids).order_by("id"))
        if len(placeholders) < len(placeholder_ids):
            raise BookingError("This placeholder isn't there anymore.", 404)
        for placeholder in placeholders:
            self.writer.remember(placeholder)
        return placeholders

    def _look_up_one(self, user_id, placeholder_id) -> None:
        if bool(user_id) == bool(placeholder_id):
            raise BookingError(NO_PERSON)
        self._look_up({"user_id": user_id, "placeholder_id": placeholder_id})

    # Changing

    @staticmethod
    def _set(booking, values: dict) -> None:
        """Fill in new values, with what follows from them."""
        for one, other in (("user_id", "placeholder_id"), ("placeholder_id", "user_id")):
            if values.get(one):
                if values.get(other):
                    raise BookingError(NO_PERSON)
                values = {**values, other: None}
        if values.get("project_id", booking.project_id) != booking.project_id:
            values = {"issue_id": None, "service_id": None, **values}
        for name, value in values.items():
            setattr(booking, name, value)
        if booking.divide == BookingDivide.FULL:
            booking.minutes = None

    def _give_line(self, bookings, is_picked) -> None:
        """New bookings are all for the same work. Nobody said which line: they get the only one there is."""
        first = bookings[0]
        self.writer.attach([first])
        if not is_picked:
            if first.service_id and not self.lines.is_open(first.service, first.project_id, first.issue):
                raise BookingError(WRONG_LINE)
            return
        clients = self.lines.clients(first.project_id, first.issue) if self.lines.is_on else []
        line = self.lines.pick(first.project_id, clients, first.first_day)
        if line:
            self.writer.remember(line)
            for row in bookings:
                row.service_id = line.id

    def _pick_line_again(self, booking) -> None:
        """It got other work, and nobody said which line that's on."""
        before = self.writer.before(booking)
        if not differs(before, booking, ["project_id", "issue_id"]):
            return
        self.writer.attach([booking])
        line = self.lines.pick_again(before, booking.project_id, booking.issue, booking.first_day)
        if line:
            self.writer.remember(line)
        booking.service_id = line.id if line else None

    def _check_line(self, booking) -> None:
        """A line that closed since can stay, as long as the work is still for the same client."""
        before = self.writer.before(booking)
        if not booking.service_id or not differs(before, booking, ["service_id", "project_id", "issue_id"]):
            return
        self.writer.attach([booking])
        is_new = differs(before, booking, ["service_id", "project_id"])
        fits = self.lines.is_open if is_new else self.lines.fits
        if not fits(booking.service, booking.project_id, booking.issue):
            raise BookingError(WRONG_LINE)

    def _follow(self, target, others) -> None:
        """Change the others of a repeat the way the target changed: moved by as many days, and what's new on it."""
        before, values = self.writer.before(target), {}
        starts, ends = target.first_day - before.first_day, target.last_day - before.last_day
        for names in TOGETHER:
            if differs(before, target, names):
                values.update({name: getattr(target, name) for name in names})
        for row in others:
            row.first_day += starts
            row.last_day += ends
            for name, value in values.items():
                setattr(row, name, value)

    @staticmethod
    def _give(rows, user_id, placeholder_id) -> None:
        for row in rows:
            row.user_id, row.placeholder_id = user_id, placeholder_id

    def _leave_repeats(self, rows) -> None:
        """Bookings that change without the rest of their repeat aren't part of it anymore."""
        mine = Counter(row.series for row in rows if row.series)
        counts = Booking.objects.filter(series__in=mine).order_by().values("series").annotate(count=Count("id"))
        whole = {row["series"] for row in counts if row["count"] == mine[row["series"]]}
        for row in rows:
            if row.series not in whole:
                row.series = None

    def _copy(self, booking, **values) -> Booking:
        """A new booking with the same content, in no repeat."""
        content = {name: getattr(booking, name) for name in CONTENT}
        copied = Booking(workspace=self.workspace, **{**content, **values})
        self.writer.attach([copied])
        return copied

    def _repeat(self, bookings, repeat) -> tuple[list[Booking], int]:
        """Make the later ones of each. Returns those that fit on their days, and how many don't."""
        copies = []
        for row in bookings:
            days = occurrences(row.first_day, row.last_day, **repeat)
            row.series = uuid4()
            copies += [self._copy(row, first_day=first, last_day=last, series=row.series) for first, last in days[1:]]
            if len(bookings) + len(copies) > MAX_BOOKINGS:
                raise BookingError(TOO_MANY)
        kept = self._that_fit(copies)
        return kept, len(copies) - len(kept)

    # Checking

    def _allow(self, bookings) -> None:
        """This person may change all of these."""
        for project_id, user_id in {(row.project_id, row.user_id) for row in bookings}:
            if self.access.can_book(project_id, user_id):
                continue
            could = user_id == self.user.id and self.access.books_self_on(project_id)
            raise BookingError(SWITCHED_OFF if could and not self.access.settings.can_book_self else ONLY_YOURS, 403)

    def _allow_undo(self, bookings) -> None:
        if not all(self.access.names(row.project) for row in bookings):
            raise BookingError(ONLY_YOURS, 403)
        self._allow(bookings)

    def _check(self, bookings, add_people=False) -> None:
        """Everything that has to be right before these can be saved, as new or as changed ones."""
        before = {row.id: self.writer.before(row) for row in bookings}
        self._allow([row for row in before.values() if row])
        for row in bookings:
            if not row.user_id and not row.placeholder_id:
                raise BookingError(NO_PERSON)
        self._allow(bookings)
        self.writer.attach(bookings)
        for row in bookings:
            old = before[row.id]
            if row.issue_id and (old is None or differs(old, row, ["issue_id"])):
                if row.issue.project_id != row.project_id:
                    raise BookingError(WRONG_WORK_ITEM)
        planned = [row for row in bookings if before[row.id] is None or differs(before[row.id], row, PLANNED)]
        self._check_values(planned)
        moved = [
            row
            for row in planned
            if row.user_id and (before[row.id] is None or differs(before[row.id], row, ["project_id", "user_id"]))
        ]
        self._add_people(moved, add_people)

    def _check_values(self, bookings) -> None:
        for row in bookings:
            if row.project.archived_at:
                raise BookingError(CLOSED)
            check_days(row.first_day, row.last_day)
            if row.divide != BookingDivide.FULL:
                if not row.minutes or row.minutes < 1:
                    raise BookingError(NO_HOURS)
                if row.divide == BookingDivide.PER_DAY and row.minutes > MAX_MINUTES:
                    raise BookingError(TOO_LONG_A_DAY)
        self._check_team(bookings)
        self._check_room(bookings)

    def _check_team(self, bookings) -> None:
        people = {row.user_id for row in bookings if row.user_id}
        if people - set(team_members(self.workspace).filter(member__in=people).values_list("member_id", flat=True)):
            raise BookingError(NOT_ON_THE_TEAM)

    def _check_room(self, bookings) -> None:
        """Every booking has a working day, and no day gets more than 24 hours."""
        hours = self._hours(bookings)
        idle = list(dict.fromkeys(self._name(row) for row in bookings if not hours[row.id]))
        if idle:
            verb = "doesn't" if len(idle) == 1 else "don't"
            raise BookingError(f"{names_of(idle)} {verb} work on these days. Pick other ones.")
        if any(minutes > MAX_MINUTES for row in bookings for _, minutes in hours[row.id]):
            raise BookingError(TOO_LONG_A_DAY)

    def _with_hours(self, bookings) -> tuple[list[Booking], list[Booking]]:
        """The ones with a working day, and the ones without."""
        hours = self._hours(bookings)
        return [row for row in bookings if hours[row.id]], [row for row in bookings if not hours[row.id]]

    def _that_fit(self, copies) -> list[Booking]:
        """The ones with a working day. With days off in between, a total can also be too much for the days left."""
        hours = self._hours(copies)
        return [row for row in copies if hours[row.id] and max(amount for _, amount in hours[row.id]) <= MAX_MINUTES]

    def _hours(self, bookings) -> dict[UUID, list[tuple[date, int]]]:
        if not bookings:
            return {}
        self.writer.attach(bookings)
        first, last = min(row.first_day for row in bookings), max(row.last_day for row in bookings)
        calendar = calendar_for(
            self.workspace, bookings, first, last, placeholders={row.placeholder for row in bookings if row.placeholder}
        )
        return {row.id: booking_days(row, calendar) for row in bookings}

    @staticmethod
    def _name(booking):
        return person_name(booking.user) if booking.user_id else booking.placeholder.name

    def _add_people(self, bookings, add_people) -> None:
        """Booking someone gives them the project. Say so first."""
        people_of = defaultdict(set)
        for row in bookings:
            people_of[row.project].add(row.user_id)
        missing = {project: missing_from(project, ids) for project, ids in people_of.items()}
        missing = {project: users for project, users in missing.items() if users}
        if missing and not add_people:
            users = sorted(
                {user for users in missing.values() for user in users}, key=lambda user: person_name(user).lower()
            )
            names, projects = names_of([person_name(user) for user in users]), [project.name for project in missing]
            raise BookingError(
                f"{names} {'isn' if len(users) == 1 else 'aren'}'t on {names_of(sorted(projects))} yet. "
                f"Booking them adds them to the project{'s' if len(projects) > 1 else ''}.",
                409,
                code="adds_people",
                people=[{"id": str(user.id), "name": person_name(user)} for user in users],
            )
        # In the same order for everyone, so two changes at once can't block each other
        for project, users in sorted(missing.items(), key=lambda item: item[0].id):
            add_to_project(project, [user.id for user in users], actor=self.user)

    # Saving

    def _write(self, action: str, bookings=(), *, removed=(), left_out=0) -> Saved:
        """Save it, and remember it for undo."""
        touched = self.writer.write(bookings, removed)
        if touched:
            before = [row for row in map(self.writer.before, touched) if row]
            keep_change(self.user, self.workspace, action, [*map(snapshot, before)], [*map(snapshot, touched)])
        return Saved(list(bookings), [row.id for row in removed], left_out)


def check_days(first_day, last_day) -> None:
    if last_day < first_day:
        raise BookingError("The last day is before the first one.")
    if first_day.year < 2000 or last_day.year > 2099:
        raise BookingError("Pick days between 2000 and 2099.")
    if last_day >= first_day + relativedelta(years=2):
        raise BookingError("A booking can be up to two years long.")


# For other modules


@transaction.atomic
def remove_bookings(bookings, *, actor, source="app") -> int:
    """Delete these bookings of one workspace. Returns how many.

    It asks nobody for access, and isn't in anyone's undo. ``bookings`` is a queryset, ``actor`` can be None.
    """
    first = bookings.select_related("workspace").first()
    if first is None:
        return 0
    writer = Writer(first.workspace, actor, source=source)
    return len(writer.write(removed=writer.lock(bookings)))


@transaction.atomic
def end_bookings(bookings, on: date, *, actor, source="app") -> int:
    """Leave nothing planned after this day: what's running ends on it, what's later is deleted.

    A total keeps the hours of the days that stay. Otherwise the same as ``remove_bookings``.
    """
    bookings = bookings.filter(last_day__gt=on)
    first = bookings.select_related("workspace").first()
    if first is None:
        return 0
    writer = Writer(first.workspace, actor, source=source)
    rows, kept, removed = writer.lock(bookings), [], []
    calendar = calendar_for(first.workspace, rows, on, on)
    for row in rows:
        minutes = [amount for day, amount in booking_days(row, calendar) if day <= on]
        # Without a working day in what's left there's nothing to keep
        (kept if minutes else removed).append(row)
        if minutes:
            row.last_day = on
            if row.divide == BookingDivide.TOTAL:
                row.minutes = sum(minutes)
    return len(writer.write(kept, removed))
