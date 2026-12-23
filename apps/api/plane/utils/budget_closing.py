# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""What budgets say about closing a project and deleting a client."""

# Module imports
from plane.db.models import BudgetState, ClientCompany
from plane.utils.closing import CloseCheck


class ClientBudgets(CloseCheck):
    """A budget is what was agreed with a client, so it doesn't go along with them."""

    key = "budgets"
    records = (ClientCompany,)
    blocks_delete = True
    asks_on_close = False

    def count(self, record, reader=None):
        return record.budgets.exclude(state=BudgetState.PROPOSED).count()
