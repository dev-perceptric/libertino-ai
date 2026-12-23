/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useCallback } from "react";
import useSWR, { useSWRConfig } from "swr";
// plane imports
import { EUserPermissions, EUserPermissionsLevel } from "@plane/constants";
import type { TApprovalScope } from "@plane/types";
// helpers
import { loadRows } from "@/helpers/load-rows.helper";
// hooks
import { useUserPermissions } from "@/hooks/store/user";
// services
import { ApprovalsService } from "@/services/approvals.service";

const approvalsService = new ApprovalsService();

const TEAM = [EUserPermissions.ADMIN, EUserPermissions.MEMBER];
// Everything about approvals shares this start, so one decision can refresh all of it
const APPROVALS_KEY = "APPROVALS";

/** What waits for a yes: for the reader, or for admins everyone's. */
export const useApprovals = (workspaceSlug: string, scope: TApprovalScope, count: number, canView: boolean) =>
  useSWR(
    canView ? `${APPROVALS_KEY}_LIST_${workspaceSlug}_${scope}_${count}` : null,
    () => loadRows(count, (limit, offset) => approvalsService.list(workspaceSlug, scope, limit, offset)),
    { keepPreviousData: true }
  );

/** For the button in the top bar. Guests don't have it. */
export const useApprovalCount = (workspaceSlug: string) => {
  const { allowPermissions } = useUserPermissions();
  const canView = allowPermissions(TEAM, EUserPermissionsLevel.WORKSPACE, workspaceSlug);
  const { data } = useSWR(canView ? `${APPROVALS_KEY}_COUNT_${workspaceSlug}` : null, () =>
    approvalsService.count(workspaceSlug)
  );
  return { count: data?.count ?? 0, isUsed: data?.is_used ?? false };
};

/** What needs a yes, and everyone's manager and stand-in. Only admins load it. */
export const useApprovalSettings = (workspaceSlug: string, canView: boolean) =>
  useSWR(canView ? `${APPROVALS_KEY}_SETTINGS_${workspaceSlug}` : null, () => approvalsService.settings(workspaceSlug));

/** Who decides while the reader is away. */
export const useStandIn = (workspaceSlug: string, canView: boolean) =>
  useSWR(canView ? `${APPROVALS_KEY}_STAND_IN_${workspaceSlug}` : null, () => approvalsService.standIn(workspaceSlug));

/** Reload the inbox, the count and the settings after a decision or another person in charge. */
export const useReloadApprovals = () => {
  const { mutate } = useSWRConfig();
  return useCallback(
    (options?: { keepsList: boolean }) =>
      mutate(
        (key) =>
          typeof key === "string" &&
          key.startsWith(APPROVALS_KEY) &&
          !(options?.keepsList && key.startsWith(`${APPROVALS_KEY}_LIST`))
      ),
    [mutate]
  );
};
