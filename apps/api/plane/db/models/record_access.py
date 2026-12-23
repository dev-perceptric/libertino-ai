# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.


def rows_for_admins(model, user, slug):
    """The rows of a workspace for its admins, and none for anyone else. For ``readable_by``."""
    return model.objects.filter(
        workspace__slug=slug,
        workspace__workspace_member__member=user,
        workspace__workspace_member__role=20,
        workspace__workspace_member__is_active=True,
    )
