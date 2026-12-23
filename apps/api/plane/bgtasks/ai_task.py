# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

from datetime import timedelta

from celery import shared_task
from django.utils import timezone

from plane.db.models import AIAction

KEEP_SUGGESTIONS = timedelta(days=30)


@shared_task
def clear_old_suggestions():
    """Suggestions are private and quickly out of date. That AI helped is worth keeping, the text isn't."""
    AIAction.objects.filter(created_at__lt=timezone.now() - KEEP_SUGGESTIONS).exclude(suggestion={}).update(
        suggestion={}
    )
