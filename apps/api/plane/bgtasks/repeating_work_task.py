# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Makes repeating work appear on its day."""

# Python imports
from datetime import timedelta

# Django imports
from django.utils import timezone

# Third party imports
from celery import shared_task

# Module imports
from plane.utils.exception_logger import log_exception


@shared_task
def make_repeating_work():
    from plane.utils.repeating_work import run_rule, running_rules

    # Where the day starts first it's already tomorrow. Each rule then looks at its own project's date
    tomorrow = (timezone.now() + timedelta(days=1)).date()
    for rule_id in list(running_rules().filter(next_date__lte=tomorrow).values_list("id", flat=True)):
        try:
            run_rule(rule_id)
        except Exception as error:
            # The next hour tries it again, and the others go on
            log_exception(error)
