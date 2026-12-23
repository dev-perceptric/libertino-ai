# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""What people have left. Counted each time, so a corrected holiday or other hours can't leave an old number behind."""

# Python imports
from collections import defaultdict
from collections.abc import Iterable
from datetime import date, timedelta
from decimal import Decimal
from typing import NamedTuple

# Module imports
from plane.db.models import TimeOff, TimeOffAllowance, TimeOffKind, TimeOffState, User
from plane.utils.approvals import today_of
from plane.utils.time_off.away import amount_on, calendar_for, days_of, time_off_rows
from plane.utils.time_off.count import NOTHING, Year, carried, sum_up, year_of
from plane.utils.time_off.kinds import limited_kinds, open_years, row_after, set_up, year_after
from plane.utils.time_tracking import latest_date

ONE_DAY = timedelta(days=1)
COUNTED = (TimeOffState.APPROVED, TimeOffState.WAITING)


class Balance(NamedTuple):
    year: Year
    # The row of that year, not saved if the year hasn't started
    allowance: TimeOffAllowance
    given: Decimal
    carried_over: Decimal
    carried_until: date | None
    lapsed: Decimal
    # Approved, up to today
    taken: Decimal
    # Approved, still to come
    planned: Decimal
    waiting: Decimal
    left: Decimal
    # How far the days of this year are below zero
    over: Decimal


class Balances:
    """The sums of these people, for any kind and year. Loads everything once.

    ``leave_out`` is a request that shouldn't count, ``add`` one that isn't saved yet.
    """

    def __init__(self, workspace, people: Iterable[User], *, leave_out=None, add: TimeOff | None = None):
        self._today = {user.id: today_of(user) for user in people}
        self._known = {}
        self.settings = set_up(workspace)
        self.years = self.settings.years
        self.kinds = {kind.id: kind for kind in limited_kinds(workspace)}
        self._load_allowances(workspace)
        if self._misses_a_year():
            open_years(workspace, latest_date(), list(self._today))
            self._load_allowances(workspace)
        rows = time_off_rows(workspace.id).filter(person_id__in=self._today, kind_id__in=self.kinds, state__in=COUNTED)
        rows = [row for row in rows if row.id != leave_out]
        if add and add.kind_id in self.kinds:
            rows.append(add)
        self._used = self._days(rows, calendar_for(workspace, rows))

    def _load_allowances(self, workspace):
        rows = TimeOffAllowance.objects.filter(
            workspace=workspace, person_id__in=self._today, kind_id__in=self.kinds
        ).select_related("changed_by")
        self._allowances = {(row.person_id, row.kind_id, row.year_start): row for row in rows.order_by("year_start")}
        # Oldest first, so the last one wins
        self._latest = {(row.person_id, row.kind_id): row for row in self._allowances.values()}

    def _misses_a_year(self):
        start = year_of(self.years, latest_date()).first_day
        return any(
            (user_id, kind.id, start) not in self._allowances
            for user_id in self._today
            for kind in self.kinds.values()
            if kind.archived_at is None
        )

    def _days(self, rows, calendar):
        used = defaultdict(list)
        for row in rows:
            today = self._today[row.person_id]
            for day in days_of(row, today):
                if amount := amount_on(row, day, calendar, today):
                    used[row.person_id, row.kind_id].append((day, amount, row.state))
        return used

    def running(self, user: User) -> Year:
        """The year that runs where this person is."""
        return year_of(self.years, self._today[user.id])

    def _allowance(self, user_id, kind, year) -> TimeOffAllowance | None:
        if found := self._allowances.get((user_id, kind.id, year.first_day)):
            return found
        last = self._latest.get((user_id, kind.id))
        if last is None or year.first_day < last.year_start:
            return None
        return row_after(last, kind, year)

    def _carried(self, user_id, kind, year, allowance) -> Decimal:
        if allowance.carried_over is not None:
            return allowance.carried_over
        if not allowance.carry_limit:
            return NOTHING
        before = self._of(user_id, kind, year_of(self.years, year.first_day - ONE_DAY), at_the_end=True)
        return carried(allowance.carry_limit, before.left) if before else NOTHING

    def _of(self, user_id, kind, year, at_the_end=False) -> Balance | None:
        key = (user_id, kind.id, year, at_the_end)
        if key not in self._known:
            self._known[key] = self._count(user_id, kind, year, at_the_end)
        return self._known[key]

    def _count(self, user_id, kind, year, at_the_end) -> Balance | None:
        allowance = self._allowance(user_id, kind, year)
        if allowance is None:
            return None
        today = year.last_day + ONE_DAY if at_the_end else self._today[user_id]
        until, before, after = allowance.carried_until, NOTHING, NOTHING
        sums = {"taken": NOTHING, "planned": NOTHING, "waiting": NOTHING}
        for day, amount, state in self._used.get((user_id, kind.id), ()):
            if not year.first_day <= day <= year.last_day:
                continue
            if until is None or day <= until:
                before += amount
            else:
                after += amount
            is_waiting = state == TimeOffState.WAITING
            sums["waiting" if is_waiting else "taken" if day <= today else "planned"] += amount
        carried_over = self._carried(user_id, kind, year, allowance)
        has_passed = until is not None and until < today
        left, lapsed, over = sum_up(allowance.amount, carried_over, before, after, has_passed)
        return Balance(year, allowance, allowance.amount, carried_over, until, lapsed, left=left, over=over, **sums)

    def of(self, user: User, kind: TimeOffKind, year: Year) -> Balance | None:
        """None for kinds without a limit, and for years before someone had a number."""
        return self._of(user.id, kind, year) if kind.id in self.kinds else None

    def next(self, user: User, kind: TimeOffKind, year: Year) -> Balance | None:
        return self.of(user, kind, year_after(self.years, year))

    def touched(self, row: TimeOff, calendar) -> list[tuple[Balance, Decimal]]:
        """The years a request takes days from, with how many. Empty for kinds without a limit."""
        today, amounts = self._today[row.person_id], {}
        for day in days_of(row, today) if row.kind_id in self.kinds else ():
            if amount := amount_on(row, day, calendar, today):
                year = year_of(self.years, day)
                amounts[year] = amounts.get(year, NOTHING) + amount
        found = [(self._of(row.person_id, self.kinds[row.kind_id], year), amount) for year, amount in amounts.items()]
        return [(balance, amount) for balance, amount in found if balance]
