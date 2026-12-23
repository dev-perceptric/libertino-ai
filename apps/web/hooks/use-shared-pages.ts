/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import useSWR, { useSWRConfig } from "swr";
// plane imports
import { EUserPermissions, EUserPermissionsLevel } from "@plane/constants";
// hooks
import { useUserPermissions } from "@/hooks/store/user";
// services
import { SharedPagesService } from "@/services/shared-pages.service";

export const sharedPagesService = new SharedPagesService();

const TEAM = [EUserPermissions.ADMIN, EUserPermissions.MEMBER];

const getProjectKey = (workspaceSlug: string, projectId: string) => `PAGE_SHARES_${workspaceSlug}_${projectId}`;

/** Guests know nothing about what clients read, so nothing loads for them. */
const useIsOnTeam = (workspaceSlug: string | undefined, projectId: string | undefined) => {
  const { allowPermissions } = useUserPermissions();
  return (
    Boolean(workspaceSlug && projectId) &&
    allowPermissions(TEAM, EUserPermissionsLevel.PROJECT, workspaceSlug, projectId)
  );
};

/** The clients who can read each page of a project. For components that observe the stores. */
export const useProjectPageShares = (workspaceSlug: string | undefined, projectId: string | undefined) => {
  const isOnTeam = useIsOnTeam(workspaceSlug, projectId);
  return useSWR(isOnTeam && workspaceSlug && projectId ? getProjectKey(workspaceSlug, projectId) : null, () =>
    sharedPagesService.projectShares(workspaceSlug ?? "", projectId ?? "")
  );
};

/** Who can read one page, and who could. For components that observe the stores. */
export const usePageShare = (
  workspaceSlug: string | undefined,
  projectId: string | undefined,
  pageId: string | undefined
) => {
  const { mutate: mutateKey } = useSWRConfig();
  const isOnTeam = useIsOnTeam(workspaceSlug, projectId);
  const shares = useSWR(
    isOnTeam && pageId ? `PAGE_SHARE_${workspaceSlug}_${projectId}_${pageId}` : null,
    () => sharedPagesService.shares(workspaceSlug ?? "", projectId ?? "", pageId ?? ""),
    // Someone may share it while another person is writing in it
    { refreshInterval: 60_000 }
  );

  /** Everything on screen that says who can read the page. */
  const refresh = async () => {
    await Promise.all([shares.mutate(), mutateKey(getProjectKey(workspaceSlug ?? "", projectId ?? ""))]);
  };

  return { ...shares, isOnTeam, refresh };
};
