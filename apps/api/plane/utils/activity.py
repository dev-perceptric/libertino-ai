# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""The history of records, and the events made from it. For now nothing is kept."""

# Python imports
from dataclasses import dataclass
from typing import Any


@dataclass(frozen=True)
class Change:
    field: str
    old: Any
    new: Any
    is_money: bool = False


def changes_between(before, after, money=frozenset()):
    return [
        Change(field, before.get(field), new, field in money)
        for field, new in after.items()
        if before.get(field) != new
    ]


def record_activity(record, verb, *, actor, changes=(), source="app", depth=0):
    return None
