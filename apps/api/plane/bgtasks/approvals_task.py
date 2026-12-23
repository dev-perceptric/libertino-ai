# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Tells the admins about requests that wait too long."""

# Third party imports
from celery import shared_task

# Django imports
from django.db import transaction
from django.utils import timezone

# Module imports
from plane.db.models import Approval, ApprovalState, Workspace
from plane.utils.approvals import LATE_AFTER, Approvers, is_late, waiting
from plane.utils.client_portal import person_name
from plane.utils.exception_logger import log_exception
from plane.utils.notify import notify


def _remind(workspace, admins, rules, approval, record):
    receivers = [admin for admin in admins if admin.id != approval.person_id]
    # Also stops a second run at the same moment
    if not receivers or not Approval.objects.filter(
        pk=approval.pk, state=ApprovalState.WAITING, reminded_at__isnull=True
    ).update(reminded_at=timezone.now()):
        return
    name, card = person_name(approval.person), rules.heading(record, receivers[0])
    subject = f"{name} has waited three days for an answer"
    notify(
        receivers,
        workspace=workspace,
        module=rules.module,
        record=record,
        text_key="approvals.notify.late",
        params={"name": name, "title_key": card["title_key"], "title_params": card["params"]},
        url=f"/{workspace.slug}/approvals/",
        email={
            "subject": subject,
            "heading": subject,
            "body": f"Admins can answer it too. It's with the approvals in {workspace.name}.",
            "button": "Open approvals",
        },
    )


@shared_task
def remind_admins() -> None:
    """Once a day. Every request is mentioned once, after three days."""
    late = Approval.objects.filter(
        state=ApprovalState.WAITING, reminded_at__isnull=True, created_at__lt=timezone.now() - LATE_AFTER
    )
    for workspace in Workspace.objects.filter(id__in=late.values("workspace_id")):
        try:
            admins = Approvers(workspace).admins
            rows = waiting(workspace.slug, lambda approval: is_late(approval) and approval.reminded_at is None)
        except Exception as e:
            log_exception(e)
            continue
        for rules, approval, record in rows:
            if not rules.tells_approvers:
                continue
            try:
                with transaction.atomic():
                    _remind(workspace, admins, rules, approval, record)
            except Exception as e:
                log_exception(e)
