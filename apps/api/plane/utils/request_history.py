# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""The history of what clients ask for."""

# Python imports
from contextlib import contextmanager

# Django imports
from django.db import transaction

# Module imports
from plane.db.models import ClientWorkItem, IntakeIssue
from plane.db.models.intake import IntakeIssueStatus
from plane.utils.activity import Change, record_activity

ANSWERS = {IntakeIssueStatus.ACCEPTED.value: "accepted", IntakeIssueStatus.REJECTED.value: "declined"}


@contextmanager
def request_answer(intake_issue, actor, source="app"):
    """Save the team's answer inside this. When it's new, it goes in the history of the client's request.

    Of two people who answer the same request at the same moment, only the first one is written down.
    """
    with transaction.atomic():
        before = (
            IntakeIssue.objects.select_for_update().values_list("status", flat=True).order_by().get(pk=intake_issue.pk)
        )
        yield
        answer = ANSWERS.get(intake_issue.status)
        if answer is None or intake_issue.status == before:
            return
        item = ClientWorkItem.objects.filter(issue_id=intake_issue.issue_id, is_request=True).first()
        if item:
            changes = [Change("status", ANSWERS.get(before, "waiting"), answer)]
            record_activity(item, "updated", actor=actor, changes=changes, source=source)
