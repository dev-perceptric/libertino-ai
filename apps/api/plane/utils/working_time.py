# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""How long people work on which day. For now everyone works eight hours from Monday to Friday."""

# Python imports
from collections import Counter

# Module imports
from plane.utils.registry import ABSENCES, load

FULL_DAY = 8 * 60


class WorkCalendar:
    def __init__(self, workspace, user_ids, first, last):
        self._away = Counter()
        for absences in load(ABSENCES):
            self._away.update(absences(workspace.id, user_ids, first, last))

    def normal(self, user_id, day):
        return FULL_DAY if day.weekday() < 5 else 0

    def working(self, user_id, day):
        return self.normal(user_id, day)

    def away(self, user_id, day):
        return self._away[(user_id, day)]

    def room(self, user_id, day):
        return max(0, self.working(user_id, day) - self.away(user_id, day))

    def holiday(self, user_id, day):
        return None


def minutes_on(user, workspace, day):
    return WorkCalendar(workspace, [user.id], day, day).working(user.id, day)
