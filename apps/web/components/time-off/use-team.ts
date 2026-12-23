/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { sortBy } from "lodash-es";
// plane imports
import { EUserPermissions } from "@plane/constants";
// hooks
import { useMember } from "@/hooks/store/use-member";

export type TTeamPerson = { id: string; name: string };

/** Everyone with time off: the admins and members, by name. For components inside an observer. */
export const useTeam = (): TTeamPerson[] => {
  const {
    workspace: { workspaceMemberIds, getWorkspaceMemberDetails },
  } = useMember();
  const team = (workspaceMemberIds ?? [])
    .map((id) => getWorkspaceMemberDetails(id))
    .flatMap((details) =>
      details && details.is_active !== false && details.role > EUserPermissions.GUEST
        ? [{ id: details.member.id, name: details.member.display_name }]
        : []
    );
  return sortBy(team, ({ name }) => name.toLocaleLowerCase());
};
