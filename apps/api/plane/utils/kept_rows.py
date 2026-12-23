# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Rows that are taken away for as long as it takes, and come back exactly as they were.

A deleted row is only kept for ``HARD_DELETE_AFTER_DAYS``. What has to come back after that is saved whole.
"""

# Python imports
import json

# Django imports
from django.core import serializers


def keep_rows(rows):
    """The rows as JSON, for ``kept_row`` and ``put_back``."""
    # With ``str`` a time keeps its microseconds
    return json.loads(json.dumps(serializers.serialize("python", rows), default=str))


def kept_row(data):
    """The row as it was, not saved. None when something it belongs to is gone."""
    row = next(serializers.deserialize("python", [data], ignorenonexistent=True)).object
    for field in row._meta.concrete_fields:
        value = getattr(row, field.attname)
        if not field.is_relation or value is None:
            continue
        if not field.related_model._default_manager.filter(pk=value).exists():
            if not field.null:
                return None
            setattr(row, field.attname, None)
    return row


def put_back(row):
    """Save a row with its own id and dates, whether or not the deleted one is still there."""
    row.save_base(raw=True)
