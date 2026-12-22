/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

// plane imports
import { EUserPermissions } from "@plane/constants";
// hooks
import { useUserPermissions } from "@/hooks/store/user";

/** Whose amounts this person sees. The server decides, and this only hides what would stay empty. Use it in an observer. */
export const useMoneyAccess = (workspaceSlug: string) => {
  const { workspaceInfoBySlug } = useUserPermissions();
  const member = workspaceInfoBySlug(workspaceSlug);
  const role = Number(member?.role ?? 0);
  return {
    /** Every amount in the workspace */
    seesAll:
      role === EUserPermissions.ADMIN || (role === EUserPermissions.MEMBER && member?.money_access === "all"),
  };
};
