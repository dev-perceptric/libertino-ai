# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Runs the messages about people's plans."""

# Third party imports
from celery import shared_task

# Module imports
from plane.utils.planning.messages import tell_people


@shared_task
def tell_people_about_their_plan() -> None:
    tell_people()
