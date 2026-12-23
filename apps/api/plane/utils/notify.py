# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Notifications about new records. A stand-in until the shared one is merged: it sends nothing yet."""


def notify(receivers, *, workspace, module, record, text_key, params, url, actor=None, project_id=None, email=None):
    """Tell people about something, in the app and by email."""
