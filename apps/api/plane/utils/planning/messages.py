# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Tells people that their next two weeks changed.

Nothing is sent right away. The first change to a booking keeps how it was, and once it's been quiet for a while the
person hears what's different now. So ten changes are one message, and moving something there and back is none.
"""

# Python imports
from dataclasses import dataclass
from datetime import date, timedelta

# Django imports
from django.db import transaction
from django.db.models import Max, Min, Q
from django.utils import timezone

# Module imports
from plane.db.models import Booking, PlanMessage, Project, User, Workspace
from plane.utils.approvals import today_of
from plane.utils.exception_logger import log_exception
from plane.utils.notify import notify
from plane.utils.planning.access import PlanAccess
from plane.utils.planning.days import booking_days, calendar_for
from plane.utils.planning.undo import restore, snapshot

QUIET = timedelta(minutes=10)
AT_MOST = timedelta(hours=1)
AHEAD = timedelta(days=13)
DAYS = ("first_day", "last_day")
HOURS = ("project_id", "divide", "minutes")
# In an email. The rest is a number
MAX_LINES = 20

SUBJECTS = {
    "booked": "You're booked{on}",
    "moved": "Your booking{on} moved",
    "changed": "Your booking{on} changed",
    "removed": "You're not booked{on} anymore",
    "unsure": "Your booking{on} isn't certain anymore",
}
SENTENCES = {
    "booked": "You're booked{on} {days}, {hours}.",
    "moved": "Your booking{on} is {days} now, {hours}.",
    "changed": "Your booking{on} {days} has {hours} now.",
    "removed": "You're not booked{on} {days} anymore.",
    "unsure": "Your booking{on} {days} isn't certain anymore.",
}


def _counts(booking, user_id) -> bool:
    """Something this person can count on. A maybe is silent."""
    return booking is not None and booking.user_id == user_id and booking.is_firm and booking.deleted_at is None


def note_changes(changes, actor) -> None:
    """Remember these changes, pairs of a booking before (or None) and after, for the people they're about.

    Only those of others, and only when the next two weeks change. ``changes`` belong to one workspace.
    """
    now, todays, rows = timezone.now(), {}, []
    for before, after in changes:
        people = {row.user_id: row.user for row in (before, after) if row is not None and row.user_id}
        for user_id, user in people.items():
            if actor and user_id == actor.id:
                continue
            today = todays.setdefault(user_id, today_of(user))
            versions = [row for row in (before, after) if _counts(row, user_id)]
            if not any(row.first_day <= today + AHEAD and row.last_day >= today for row in versions):
                continue
            rows.append(
                PlanMessage(
                    workspace_id=after.workspace_id,
                    user_id=user_id,
                    booking_id=after.id,
                    before=snapshot(before) if _counts(before, user_id) else None,
                    actor=actor,
                    first_at=now,
                    last_at=now,
                )
            )
    # Whoever is told already keeps what they knew first
    PlanMessage.objects.bulk_create(
        rows, update_conflicts=True, unique_fields=["user", "booking_id"], update_fields=["actor", "last_at"]
    )


@dataclass
class News:
    """One thing that's different, and the booking to show for it."""

    kind: str
    booking: Booking
    project: str = ""
    hours: float = 0

    @property
    def params(self) -> dict:
        booking = self.booking
        return {
            "project": self.project,
            # The texts can't ask whether a name is empty
            "named": "yes" if self.project else "no",
            "first": booking.first_day.isoformat(),
            "last": booking.last_day.isoformat(),
            "one_day": "yes" if booking.first_day == booking.last_day else "no",
            "hours": self.hours,
        }

    def _fill(self, text):
        booking = self.booking
        days = f"from {_day(booking.first_day)} to {_day(booking.last_day)}"
        return text.format(
            on=f" on {self.project}" if self.project else "",
            days=f"on {_day(booking.first_day)}" if booking.first_day == booking.last_day else days,
            hours="1 hour" if self.hours == 1 else f"{self.hours} hours",
        )

    @property
    def subject(self) -> str:
        return self._fill(SUBJECTS[self.kind])

    @property
    def sentence(self) -> str:
        return self._fill(SENTENCES[self.kind])


def _day(day: date) -> str:
    return f"{day:%B} {day.day}"


def _compare(before, now, user_id, access) -> News | None:
    """What this person has to know. ``before`` is None when they weren't booked."""
    if _counts(now, user_id) and now.project.deleted_at is None:
        if before is None:
            return News("booked", now)
        if any(getattr(before, name) != getattr(now, name) for name in DAYS):
            return News("moved", now)
        return News("changed", now) if any(getattr(before, name) != getattr(now, name) for name in HOURS) else None
    if before is None:
        return None
    is_maybe = now is not None and now.user_id == user_id and now.deleted_at is None and now.project.deleted_at is None
    # A maybe they can't see is gone, as far as they know
    return News("unsure", now) if is_maybe and access.sees_maybe(now) else News("removed", before)


def _news_for(messages, access) -> list[News]:
    now = Booking.all_objects.select_related("project").in_bulk([row.booking_id for row in messages])
    found = []
    for row in messages:
        before = None
        if row.before:
            before = Booking(workspace=access.workspace)
            restore(before, row.before)
        if news := _compare(before, now.get(row.booking_id), access.user.id, access):
            found.append(news)
    projects = Project.all_objects.in_bulk({news.booking.project_id for news in found})
    bookings = [news.booking for news in found]
    if bookings:
        calendar = calendar_for(access.workspace, bookings, bookings[0].first_day, bookings[0].last_day)
    for news in found:
        project = projects.get(news.booking.project_id)
        news.project = project.name if project and access.names(project) else ""
        hours = round(sum(minutes for _, minutes in booking_days(news.booking, calendar)) / 60, 1)
        news.hours = int(hours) if hours == int(hours) else hours
    return sorted(found, key=lambda news: (news.booking.first_day, news.booking.last_day))


def _send(user, workspace, messages) -> bool:
    news = _news_for(messages, PlanAccess(user, workspace))
    if not news:
        return False
    actors = {row.actor_id: row.actor for row in messages}
    shared = {
        "workspace": workspace,
        "module": "planning",
        "record": news[0].booking,
        "url": f"/{workspace.slug}/profile/{user.id}/plan/",
        "actor": actors.popitem()[1] if len(actors) == 1 else None,
    }
    if len(news) == 1:
        [only] = news
        text_key, params, subject = only.kind, only.params, only.subject
    else:
        text_key, params, subject = "many", {"count": len(news)}, "Your plan changed"
    lines = [row.sentence for row in news[:MAX_LINES]]
    if len(news) > MAX_LINES:
        lines.append(f"{len(news) - MAX_LINES} more changed.")
    email = {"subject": subject, "heading": subject, "body": " ".join(lines), "button": "Open my plan"}
    notify([user.id], text_key=f"planning.notify.{text_key}", params=params, email=email, **shared)
    return True


@transaction.atomic
def _tell(user_id, workspace_id, now) -> bool:
    """Tell one person, if it's still time to. Someone changing their plan right now goes first."""
    own = PlanMessage.objects.filter(user_id=user_id, workspace_id=workspace_id)
    messages = list(
        own.select_for_update(of=("self",), skip_locked=True).select_related("actor").order_by("first_at", "id")
    )
    if not messages or own.count() != len(messages):
        return False
    if max(row.last_at for row in messages) > now - QUIET and min(row.first_at for row in messages) > now - AT_MOST:
        return False
    told = _send(User.objects.get(id=user_id), Workspace.objects.get(id=workspace_id), messages)
    PlanMessage.objects.filter(id__in=[row.id for row in messages]).delete(soft=False)
    return told


def tell_people(now=None) -> int:
    """Tell everyone whose plan changed and has been quiet since. Returns how many people got a message."""
    now, told = now or timezone.now(), 0
    waiting = (
        PlanMessage.objects.order_by()
        .values_list("user_id", "workspace_id")
        .annotate(first=Min("first_at"), last=Max("last_at"))
        .filter(Q(last__lte=now - QUIET) | Q(first__lte=now - AT_MOST))
    )
    for user_id, workspace_id, *_ in list(waiting):
        try:
            told += _tell(user_id, workspace_id, now)
        except Exception as error:
            # The others still hear about theirs, and this one is tried again
            log_exception(error)
    return told
