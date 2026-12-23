/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { sortBy } from "lodash-es";
// plane imports
import { EUserPermissions, EUserPermissionsLevel } from "@plane/constants";
// hooks
import { useMember } from "@/hooks/store/use-member";
import { useUser, useUserPermissions } from "@/hooks/store/user";

export type TTeamMember = { id: string; name: string; avatarUrl: string | null };

/** Everyone on the team by name, without guests, bots and people who left. Use it in an observer. */
export const useTeam = (): TTeamMember[] => {
  const {
    getUserDetails,
    workspace: { workspaceMemberIds, getWorkspaceMemberDetails },
  } = useMember();
  const team = (workspaceMemberIds ?? []).flatMap((id) => {
    const member = getWorkspaceMemberDetails(id);
    const user = getUserDetails(id);
    const isOnTeam = Number(member?.role ?? 0) >= EUserPermissions.MEMBER && member?.is_active !== false;
    if (!isOnTeam || !user || user.is_bot) return [];
    const name = [user.first_name, user.last_name].filter(Boolean).join(" ") || user.display_name;
    return [{ id, name, avatarUrl: user.avatar_url || null }];
  });
  return sortBy(team, ({ name }) => name.toLocaleLowerCase());
};

/** Who's looking, and whether they run the workspace. Use it in an observer. */
export const useReader = (workspaceSlug: string): { id: string; isAdmin: boolean } => {
  const { data: user } = useUser();
  const { allowPermissions } = useUserPermissions();
  return {
    id: user?.id ?? "",
    isAdmin: allowPermissions([EUserPermissions.ADMIN], EUserPermissionsLevel.WORKSPACE, workspaceSlug),
  };
};
