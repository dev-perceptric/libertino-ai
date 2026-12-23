# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.


class ContentError(ValueError):
    """Something in a rule that can't be saved. ``part`` and ``index`` say where: name, where, when, if or then."""

    def __init__(self, message, part="", index=None):
        super().__init__(message)
        self.payload = {"error": message, "part": part, "index": index}
