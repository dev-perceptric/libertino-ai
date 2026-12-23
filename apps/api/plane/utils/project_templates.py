# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Project templates. A stand-in until the shared one is merged: only the base class of a part."""


class TemplatePart:
    """Something a template keeps. Dates are day distances from ``start``, ``ids`` maps old ids to new ones."""

    key = ""

    def collect(self, project, start):
        raise NotImplementedError

    def create(self, project, items, ids, start, actor):
        raise NotImplementedError
