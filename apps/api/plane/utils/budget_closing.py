# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""What budgets say about closing a project, and about deleting a project or a client."""

# Module imports
from plane.db.models import BudgetState, ClientCompany, Project
from plane.utils.closing import CloseCheck


class ClientBudgets(CloseCheck):
    """A budget is what was agreed with a client, so it doesn't go along with them or their project."""

    key = "budgets"
    records = (ClientCompany, Project)
    blocks_delete = True
    asks_on_close = False

    def count(self, record, reader=None):
        return record.budgets.exclude(state=BudgetState.PROPOSED).count()


class OpenBudgets(CloseCheck):
    """Closing a project leaves its budgets as they are, so it says which ones still go on."""

    key = "open_budgets"

    def budgets(self, project):
        return project.budgets.filter(state=BudgetState.ACTIVE)

    def count(self, record, reader=None):
        return self.budgets(record).count()

    def url(self, record):
        ids = list(self.budgets(record).values_list("id", flat=True)[:2])
        page = f"/{record.workspace.slug}/budgets/"
        return f"{page}{ids[0]}/" if len(ids) == 1 else f"{page}?project={record.id}"
