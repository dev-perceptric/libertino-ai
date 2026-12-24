# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Finishing a budget. The same checks count as for a person, and what only a person can decide stays with them."""

# Third party imports
from rest_framework.exceptions import PermissionDenied

# Module imports
from plane.db.models import Budget, BudgetState
from plane.utils.automations.actions.base import Action, Fail, Plan, Skip
from plane.utils.finishing import AlreadyFinished, CantFinish, finish_budget
from plane.utils.money import Money


def why_not(error):
    """What to tell the owner of the rule. Never what's open: who works on what isn't theirs to read here."""
    if blocking := sum(row["count"] for row in error.open or () if row["blocks"]):
        return Fail("still_open", count=blocking)
    return Fail("bookings_open" if error.field == "remove_bookings" else "not_allowed")


class FinishBudget(Action):
    """With today's date. It never says that nothing more gets invoiced, and never removes bookings."""

    key = "finish_budget"
    changes_record = True

    def plan(self, data, run):
        if run.record.state == BudgetState.FINISHED:
            raise Skip("already_finished")
        money = Money(run.owner, run.slug)
        if not money.sees(run.record):
            raise Fail("not_allowed")
        changes = [
            {"field": "budget_state", "old": BudgetState.ACTIVE.value, "new": BudgetState.FINISHED.value},
        ]
        return Plan(changes=changes, data={"money": money})

    def do(self, plan, run):
        depth = 1 if run.is_test else run.run.depth + 1
        try:
            finish_budget(run.record.pk, money=plan.data["money"], source="rule", depth=depth)
        except AlreadyFinished as error:
            raise Skip("already_finished") from error
        except CantFinish as error:
            raise why_not(error) from error
        except PermissionDenied as error:
            raise Fail("not_allowed") from error
        except Budget.DoesNotExist as error:
            raise Skip("record_gone") from error
        run.touch(run.record.pk, ["state", "finished_on"])
        return {"params": {}}
