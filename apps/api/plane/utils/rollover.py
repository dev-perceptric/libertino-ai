# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""How hours of a retainer roll over from one period to the next.

It's worked out from the time on every read, so late or changed hours correct each later period.
Only a correction by hand is stored. There's no Django in here.
"""

# Python imports
from collections.abc import Sequence
from dataclasses import dataclass


@dataclass(frozen=True)
class Terms:
    """One line in one period that ran. Everything is in minutes."""

    own: int
    used: int
    # What happens with unused hours: end, roll_over, or roll_over_for a number of periods
    unused: str
    lasts: int | None
    # What happens with hours over the limit: given_away, billed or from_next
    extra: str
    # The hours carried in, when someone set them by hand
    corrected: int | None = None


@dataclass(frozen=True)
class Hours:
    own: int
    # Carried in from earlier periods. Below zero, the one before took them already
    rolled: int
    # The same, without a correction
    worked_out: int
    available: int
    used: int
    extra: int
    # Where the carried hours come from: the index of the period and the minutes. -1 is before the first one
    sources: tuple[tuple[int, int], ...]


def lasting(terms: Terms) -> int | None:
    """How many periods hours that weren't used can still be used after their own. None is always."""
    return {"end": 0, "roll_over_for": terms.lasts}.get(terms.unused)


def use_up(lots, minutes):
    """Take minutes from the oldest hours first. What's empty is dropped."""
    left = []
    for index, lasts, available in lots:
        taken = min(available, minutes)
        minutes -= taken
        if available > taken:
            left.append((index, lasts, available - taken))
    return left


def carry_on(periods: Sequence[Terms]) -> list[Hours]:
    """The hours of each period, the oldest first."""
    # Hours that can still be used: the period they come from, how long they last, and how many. The oldest first
    lots: list[tuple[int, int | None, int]] = []
    debt, result = 0, []
    for index, terms in enumerate(periods):
        lots = [lot for lot in lots if lot[1] is None or index - lot[0] <= lot[1]]
        worked_out = sum(minutes for *_, minutes in lots) - debt
        if terms.corrected is not None:
            lots = [(index - 1, lasting(terms), terms.corrected)] if terms.corrected > 0 else []
            debt = max(0, -terms.corrected)
        rolled = sum(minutes for *_, minutes in lots)
        # A period can't go below zero. What's still owed is taken from the one after
        own, still_owed = max(0, terms.own - debt), max(0, debt - terms.own)
        available = own + rolled
        extra = max(0, terms.used - available)
        sources = [(source, minutes) for source, _, minutes in lots]
        if debt:
            sources.append((index - 1, -debt))
        result.append(
            Hours(
                own=terms.own,
                rolled=rolled - debt,
                worked_out=worked_out,
                available=available,
                used=terms.used,
                extra=extra,
                sources=tuple(sources),
            )
        )
        lots = use_up([*lots, (index, lasting(terms), own)], terms.used)
        debt = still_owed + (extra if terms.extra == "from_next" else 0)
    return result
