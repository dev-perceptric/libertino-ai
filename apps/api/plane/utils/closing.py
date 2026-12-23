# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""What can still be open when someone closes a project or archives a client."""

# Module imports
from plane.db.models import Project


class CloseCheck:
    """Something that can still be open in a project or at a client. ``CLOSE_CHECKS`` in the registry lists them."""

    key = ""
    # What it knows how to count
    records = (Project,)
    blocks_delete = False

    @property
    def text_key(self):
        """The text in the app, with a ``count``."""
        return f"project_closing.open.{self.key}"

    def count(self, record, reader) -> int:
        return 0

    def url(self, record) -> str:
        return f"/{record.workspace.slug}/projects/{record.id}/overview/"

    def resolve(self, record, actor):
        """Take care of it."""
