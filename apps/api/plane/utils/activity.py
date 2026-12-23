# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""The history of records that aren't work items."""

# Python imports
from dataclasses import dataclass
from typing import Any


@dataclass
class Change:
    field: str
    old: Any
    new: Any
    is_money: bool = False


def changes_between(before, after, money=frozenset()):
    return [
        Change(field, before.get(field), value, field in money)
        for field, value in after.items()
        if before.get(field) != value
    ]


def record_activity(record, verb, *, actor, changes=(), source="app", depth=0):
    """Does nothing until the history of records is there."""
