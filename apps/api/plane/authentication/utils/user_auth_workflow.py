# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

from plane.utils.client_portal import claim_client_contacts

from .workspace_project_join import can_claim_invites_by_email, process_workspace_project_invitations


def post_user_auth_workflow(user, is_signup, request):
    process_workspace_project_invitations(user=user)
    if can_claim_invites_by_email(user):
        claim_client_contacts(user)
