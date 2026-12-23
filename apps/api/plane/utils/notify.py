# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Messages to people on the team, in the app and by email."""


def notify(receivers, *, workspace, module, record, text_key, params, url, actor=None, project_id=None, email=None):
    """Does nothing until notifications can be about more than work items."""
