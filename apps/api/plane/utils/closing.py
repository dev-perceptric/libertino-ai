# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""What still stands open when a project or client gets closed. The base class until the shared one is merged."""


class CloseCheck:
    """``record`` is a Project or a ClientCompany, ``reader`` the person who asks."""

    key = ""
    blocks_delete = False

    def count(self, record, reader):
        raise NotImplementedError

    def url(self, record):
        raise NotImplementedError

    def resolve(self, record, actor):
        raise NotImplementedError
