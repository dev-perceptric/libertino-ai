# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""A timer that can start with nothing chosen, and the time that waits under To finish."""

from datetime import date

import pytest
from django.db import IntegrityError, transaction
from django.utils import timezone

from plane.db.models import Timer

pytestmark = [pytest.mark.contract, pytest.mark.django_db]


def test_one_running_timer_and_any_number_of_stopped_ones(ws, web, item):
    now = timezone.now()
    for _ in range(2):
        Timer.objects.create(workspace=ws, user=ws.owner, seconds=600, stopped_at=now, day=date(2026, 12, 21))
    running = Timer.objects.create(user=ws.owner, issue=item, project=web, running_since=now)
    # It still takes its workspace from the project
    assert running.workspace_id == ws.id
    with pytest.raises(IntegrityError), transaction.atomic():
        Timer.objects.create(workspace=ws, user=ws.owner, running_since=now)
