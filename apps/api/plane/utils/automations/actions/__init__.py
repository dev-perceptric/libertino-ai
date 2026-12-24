# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""What a rule can do. Another module adds its action to ``ACTIONS``."""

# Module imports
from plane.utils.automations.actions.base import Fail, NewWork, Plan, RunCtx, Skip, depends_on
from plane.utils.automations.actions.budget import FinishBudget
from plane.utils.automations.actions.client import EmailClient
from plane.utils.automations.actions.tell import AskUpdate, Tell
from plane.utils.automations.actions.work import Change, Comment, MakeWorkItem

ACTIONS = {
    action.key: action
    for action in (Tell(), EmailClient(), Change(), MakeWorkItem(), Comment(), AskUpdate(), FinishBudget())
}

__all__ = ["ACTIONS", "Fail", "NewWork", "Plan", "RunCtx", "Skip", "depends_on"]
