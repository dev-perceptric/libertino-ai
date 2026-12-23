# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Project templates: turning a project into something reusable, and starting a new one from it.

Building the project itself happens in project_template_build.
"""

# Python imports
from datetime import timedelta


class TemplatePart:
    """Something else a template keeps, such as milestones. Features add theirs to TEMPLATE_PARTS.

    Dates are days from ``start``, and ``ids`` maps the old ids of everything copied so far to the new ones.
    """

    key = ""
    # Set before create, from the template
    moves_weekends = True

    def collect(self, project, start):
        """The project's records as a list of dicts that fit in JSON."""
        raise NotImplementedError

    def create(self, project, items, ids, start, actor):
        """Make those records in a new project. Runs in the transaction that makes the project."""
        raise NotImplementedError

    def day(self, start, days):
        return real_day(start, days, self.moves_weekends)


def distance(start, day):
    """Days from the start: 0 is the first day, and work before it is negative."""
    return (day - start).days if day else None


def real_day(start, days, moves_weekends):
    if days is None:
        return None
    try:
        day = start + timedelta(days=days)
        if moves_weekends and day.weekday() > 4:
            day += timedelta(days=7 - day.weekday())
    except OverflowError:
        return None
    return day


class Roles:
    """The roles people have in a project. Only roles with work get an id and end up in the template."""

    def __init__(self, names):
        self.names = {str(user_id): " ".join(name.split()) for user_id, name in names.items()}
        self.keeps_people = False
        self.found = {}

    @classmethod
    def keeping(cls, user_ids):
        """A role per person, named after their id. For a copy, where two designers stay two people."""
        roles = cls({user_id: str(user_id) for user_id in user_ids})
        roles.keeps_people = True
        return roles

    def of(self, user_id):
        name = self.names.get(str(user_id))
        if not name:
            return None
        role = self.found.setdefault(name.casefold(), {"id": f"r{len(self.found) + 1}", "name": name})
        return role["id"]

    def mention(self, user_id, person):
        """What stands in a text where someone was mentioned. None leaves the mention as it is."""
        role = self.names.get(str(user_id))
        if self.keeps_people and role:
            return None
        name = role or person
        return f"@{name}" if name else ""

    def as_list(self):
        return list(self.found.values())
