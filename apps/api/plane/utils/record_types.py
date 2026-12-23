# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Which models keep a history. What a model needs for it is in ``plane.utils.activity``."""

# Python imports
from functools import cache

# Django imports
from django.apps import apps
from django.db import models


@cache
def _record_models() -> dict[str, type[models.Model]]:
    rows = apps.get_app_config("db").get_models()
    return {model.RECORD_TYPE: model for model in rows if hasattr(model, "RECORD_TYPE")}


def record_model(record_type: str) -> type[models.Model] | None:
    return _record_models().get(record_type)


def event_record_types() -> set[str]:
    """The record types that publish events, besides work items."""
    return {key for key, model in _record_models().items() if getattr(model, "PUBLISHES_EVENTS", True)}
