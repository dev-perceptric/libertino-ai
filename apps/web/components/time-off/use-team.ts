/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

// plane imports
import { EUserPermissions } from "@plane/constants";
import { useTranslation } from "@plane/i18n";
import type { IUserLite } from "@plane/types";
// hooks
import { useMember } from "@/hooks/store/use-member";
// local imports
import { sortByName } from "./helper";

export type TTeamPerson = { id: string; name: string };

/** The same name the server uses. */
const getName = ({
  first_name,
  last_name,
  display_name,
}: Pick<IUserLite, "first_name" | "last_name" | "display_name">) => `${first_name} ${last_name}`.trim() || display_name;

/** Everyone with time off: the admins and members, by name. For components inside an observer. */
export const useTeam = (): TTeamPerson[] => {
  const {
    workspace: { workspaceMemberIds, getWorkspaceMemberDetails },
  } = useMember();
  const { currentLocale } = useTranslation();
  const team = (workspaceMemberIds ?? [])
    .map((id) => getWorkspaceMemberDetails(id))
    .flatMap((details) =>
      details && details.is_active !== false && details.role > EUserPermissions.GUEST
        ? [{ id: details.member.id, name: getName(details.member) }]
        : []
    );
  return sortByName(team, ({ name }) => name, currentLocale);
};
