# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Notifications from modules. Stand-in: sends nothing. The real file comes with the shared parts."""


def notify(
    receivers, *, workspace, module, record, text_key, params, url, actor=None, project_id=None, email=None
) -> None:
    pass
