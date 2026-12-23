# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Changes to more work items than fit in a request, and the one email clients get about a change."""

# Python imports
from collections import defaultdict
from datetime import timedelta

# Third party imports
from celery import shared_task

# Django imports
from django.utils import timezone

# Module imports
from plane.bgtasks.client_portal_task import (
    PROGRESS_EMAILS,
    _contact_emails,
    _item_path,
    _send,
    take_progress,
)
from plane.db.models import BulkChange, BulkChangeState
from plane.utils.bulk_changes import UNDO_SECONDS, run_bulk_change, run_undo
from plane.utils.client_portal import shared_client_items
from plane.utils.exception_logger import log_exception

NAMES_SHOWN = 10
# For several requests at once: the word in front, the heading, and what it means
SUMMARIES = {
    "accepted": ("Accepted", "are accepted", "The team has added them to their list of work."),
    "done": ("Finished", "are finished", "You'll find the details and the files in the portal."),
    "closed": ("Closed", "were closed", "The team won't be working on these."),
}


@shared_task
def run_bulk_change_task(change_id):
    run_bulk_change(change_id)


@shared_task
def undo_bulk_change_task(change_id):
    run_undo(change_id)


@shared_task
def tell_clients_about_bulk_change(change_id):
    """One email to each person at a client, about all their requests that were finished or closed."""
    now = timezone.now()
    final = BulkChange.objects.filter(
        pk=change_id,
        state__in=[BulkChangeState.DONE, BulkChangeState.FAILED],
        finished_at__lte=now - timedelta(seconds=UNDO_SECONDS),
        clients_told_at__isnull=True,
    )
    # Of two tasks for the same change, one gets to update the row and send
    if not final.update(clients_told_at=now):
        return
    change = BulkChange.objects.select_related("workspace").get(pk=change_id)
    news, addresses = defaultdict(list), {}
    for item in changed_items(change):
        progress = take_progress(item)
        if not progress:
            continue
        key = (item.company_id, item.requested_by_id)
        if key not in addresses:
            addresses[key] = _contact_emails(item, exclude_user_id=change.actor_id)
        for email in addresses[key]:
            news[email].append((item, progress))
    for email, rows in news.items():
        try:
            _send([email], change.workspace, **summary(rows, change.workspace))
        except Exception as e:
            log_exception(e)


def changed_items(change):
    """The shared work items this change gave another state."""
    ids = [result["id"] for result in change.results if "state_id" in result["fields"] and not result.get("undone")]
    return shared_client_items().filter(issue_id__in=ids).order_by("issue__name")


def summary(rows, workspace):
    if len(rows) == 1:
        item, progress = rows[0]
        subject, heading, body = PROGRESS_EMAILS[progress]
        name = item.issue.name
        return {
            "path": _item_path(item),
            "subject": subject.replace("{name}", name),
            "heading": heading.replace("{name}", name),
            "body": body,
            "quote": item.decline_reason if progress == "closed" else "",
            "button": "See it in the portal",
        }
    names = defaultdict(list)
    for item, progress in rows:
        names[progress].append(item.issue.name)
    count = f"{len(rows)} of your requests"
    common = {"path": f"/portal/{workspace.slug}/requests/", "button": "See them in the portal"}
    if len(names) == 1:
        word, verb, meaning = SUMMARIES[next(iter(names))]
        return {
            **common,
            "subject": f"{word}: {count}",
            "heading": f"{count} {verb}",
            "body": f"{listed(next(iter(names.values())))}. {meaning}",
        }
    parts = [f"{SUMMARIES[key][0]}: {listed(names[key])}." for key in ("done", "closed", "accepted") if key in names]
    return {**common, "subject": f"News on {count}", "heading": f"News on {count}", "body": " ".join(parts)}


def listed(names):
    """``Menu, Sign and 2 more``"""
    shown, more = names[:NAMES_SHOWN], len(names) - NAMES_SHOWN
    if more > 0:
        return f"{', '.join(shown)} and {more} more"
    return f"{', '.join(shown[:-1])} and {shown[-1]}" if len(shown) > 1 else shown[0]
