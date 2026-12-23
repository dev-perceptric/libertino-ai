# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""What's on invoices already. Billing says so through ``registry.INVOICED``; without it nothing is."""

# Python imports
from decimal import Decimal
from uuid import UUID

# Module imports
from plane.utils import registry


def knows_invoices() -> bool:
    """Whether anything here keeps invoices. Without that nobody can say what still has to go on one."""
    return bool(registry.INVOICED)


def _asked(name, ids) -> dict[UUID, Decimal]:
    ids, found = list(ids), {}
    for source in registry.load(registry.INVOICED) if ids else ():
        for record_id, amount in getattr(source(), name)(ids).items():
            found[record_id] = found.get(record_id, Decimal(0)) + amount
    return found


def invoiced_on_lines(line_ids) -> dict[UUID, Decimal]:
    """What was invoiced for the work on each of these budget lines, in the budget's currency. Lines without are left out."""
    return _asked("lines", line_ids)


def invoiced_expenses(expense_ids) -> dict[UUID, Decimal]:
    """What each of these expenses came to on its invoice. The ones that aren't on one are left out."""
    return _asked("expenses", expense_ids)
