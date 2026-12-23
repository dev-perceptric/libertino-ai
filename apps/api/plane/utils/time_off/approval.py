# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Time off in the approval inbox: what the card says, and what a yes does."""

# Python imports
from functools import cached_property

# Module imports
from plane.db.models import TimeOff, TimeOffApprovedAs, TimeOffKind, TimeOffState, TimeOffType, TimeOffUnit
from plane.utils.approvals import ApprovalError, ApprovalKind, today_of
from plane.utils.client_portal import person_name
from plane.utils.time_off.away import (
    amount_of,
    assigned_to,
    calendar_for,
    counted_until,
    open_work,
    others_away,
    time_off_rows,
)
from plane.utils.time_off.balances import Balances
from plane.utils.time_off.bookings import certain_bookings
from plane.utils.time_off.requests import approve, in_the_way, remember

# Names on a card before it says how many more
NAMES = 3


def asked_afterwards(row: TimeOff) -> bool:
    """Whether the first day was over when they asked."""
    return row.first_day < today_of(row.person, row.created_at)


class Facts:
    """What's around these requests. Loads everything for all of them together, once a card needs it."""

    def __init__(self, rows: list[TimeOff], balances: Balances | None = None):
        self.rows = rows
        self.workspace = rows[0].workspace
        self._given = balances

    @cached_property
    def calendar(self):
        return calendar_for(self.workspace, self.rows)

    @cached_property
    def _balances(self) -> Balances:
        return self._given or Balances(self.workspace, list({row.person_id: row.person for row in self.rows}.values()))

    def days(self, row: TimeOff) -> tuple:
        return row.first_day, counted_until(row, today_of(row.person))

    @cached_property
    def _range(self) -> tuple:
        days = [self.days(row) for row in self.rows]
        return min(first for first, _ in days), max(last for _, last in days)

    @cached_property
    def _away(self) -> list[dict]:
        return others_away(self.workspace, *self._range)

    @cached_property
    def _due(self) -> list[tuple]:
        people = {row.person_id for row in self.rows}
        items = assigned_to(open_work(self.workspace), people).filter(target_date__range=self._range)
        return list(items.order_by().values_list("issue_assignee__assignee_id", "target_date"))

    @cached_property
    def _booked(self) -> list[tuple]:
        people = {row.person_id for row in self.rows if row.kind.type == TimeOffType.AWAY}
        rows = certain_bookings(self.workspace, people, *self._range)
        return list(rows.values_list("user_id", "first_day", "last_day"))

    def amount(self, row: TimeOff):
        return amount_of(row, self.calendar, today_of(row.person))

    def years(self, row: TimeOff) -> list[tuple]:
        """The balance of each year it takes days from, with this request counted, and how many it takes."""
        return self._balances.touched(row, self.calendar)

    def away_too(self, row: TimeOff) -> list[dict]:
        first, last = self.days(row)
        return [
            line
            for line in self._away
            if line["person"]["id"] != str(row.person_id) and line["first_day"] <= last and line["last_day"] >= first
        ]

    def work_due(self, row: TimeOff) -> int:
        first, last = self.days(row)
        return sum(person_id == row.person_id and first <= day <= last for person_id, day in self._due)

    def is_booked(self, row: TimeOff) -> bool:
        first, last = self.days(row)
        return any(
            person_id == row.person_id and starts <= last and ends >= first for person_id, starts, ends in self._booked
        )


def _text(key: str, **params) -> dict:
    return {"text_key": key, "params": params}


def _amount(value, kind: TimeOffKind) -> dict:
    unit = "hours" if kind.unit == TimeOffUnit.HOURS else "days"
    return _text(f"time_off.amount.{unit}", amount=round(float(value), 2))


def _names(lines: list[dict]) -> str:
    names = sorted({line["person"]["name"] for line in lines}, key=str.lower)
    more = f" +{len(names) - NAMES}" if len(names) > NAMES else ""
    return ", ".join(names[:NAMES]) + more


class TimeOffApproval(ApprovalKind):
    key = "time_off"
    module = "time_off"
    # Each kind of time off says itself if it needs a yes
    can_switch = False
    alone_is_yes = True

    def get_records(self, ids) -> dict:
        rows = {row.id: row for row in time_off_rows().filter(pk__in=ids)}
        facts = Facts(list(rows.values())) if rows else None
        for row in rows.values():
            row.facts = facts
        return rows

    def card(self, record, reader) -> dict:
        """Only people who decide get the facts."""
        facts = getattr(record, "facts", None) or Facts([record])
        return {
            **self.heading(record, reader),
            "facts": self.facts(record, facts),
            "warnings": self.warnings(record, facts),
        }

    def heading(self, record, reader) -> dict:
        """This also goes into emails, so it names just the days."""
        title, params = self.title(record)
        return {
            "title_key": f"time_off.card.{title}",
            "params": params,
            "url": f"/{record.workspace.slug}/time-off/?request={record.id}",
        }

    @staticmethod
    def title(row):
        first, last = row.first_day.isoformat(), row.last_day.isoformat()
        if first != last:
            return "title", {"first_day": first, "last_day": last}
        return "title_half" if row.first_is_half else "title_day", {"day": first}

    @staticmethod
    def facts(row, facts: Facts) -> list[dict]:
        kind = row.kind
        found = {
            "kind": kind.name or _text(f"time_off.presets.{kind.preset}"),
            "takes": _amount(facts.amount(row), kind),
        }
        if years := facts.years(row):
            found["left_after"] = _amount(min(balance.left for balance, _ in years), kind)
        if away := facts.away_too(row):
            found["away_too"] = _names(away)
        if row.note:
            found["note"] = row.note
        return [{"label_key": f"time_off.card.{label}", "value": value} for label, value in found.items()]

    @staticmethod
    def warnings(row, facts: Facts) -> list[dict]:
        found = []
        over = max((balance.over for balance, _ in facts.years(row)), default=0)
        if over:
            found.append(_text("time_off.card.over", amount=round(float(over), 2)))
        if asked_afterwards(row):
            found.append(_text("time_off.card.past"))
        if count := facts.work_due(row):
            found.append(_text("time_off.card.work_due", count=count))
        if facts.is_booked(row):
            found.append(_text("time_off.card.booked"))
        return found

    def on_decided(self, record, state, by, note) -> None:
        if state != TimeOffState.APPROVED:
            record.state = state
            record.save(update_fields=["state", "updated_at"])
            remember(record, state, actor=by)
            return
        if in_the_way(record, (TimeOffState.APPROVED,)):
            name = person_name(record.person)
            raise ApprovalError(
                f"{name} has other time off on those days by now. Send it back, so they can pick other days."
            )
        is_own = by.id == record.person_id
        approve(record, TimeOffApprovedAs.ALONE if is_own else TimeOffApprovedAs.ANSWER, by=by)
