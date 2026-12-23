# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Changes to more work items than fit in a request."""

# Third party imports
from celery import shared_task

# Module imports
from plane.utils.bulk_changes import run_bulk_change, run_undo


@shared_task
def run_bulk_change_task(change_id):
    run_bulk_change(change_id)


@shared_task
def undo_bulk_change_task(change_id):
    run_undo(change_id)
