/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import useSWR from "swr";
// plane imports
import { EUserPermissions, EUserPermissionsLevel } from "@plane/constants";
import type { TAIFeature } from "@plane/types";
// hooks
import { useModules } from "@/hooks/use-modules";
import { useUserPermissions } from "@/hooks/store/user";
// services
import { AIService } from "@/services/ai.service";

const aiService = new AIService();

const TEAM = [EUserPermissions.ADMIN, EUserPermissions.MEMBER];

export const getAISettingsKey = (workspaceSlug: string) => `AI_SETTINGS_${workspaceSlug}`;

/** What AI may help with here. `can` says no while loading, so a button never shows up and goes away again. */
export const useAI = (workspaceSlug: string) => {
  const { allowPermissions } = useUserPermissions();
  const { isOn } = useModules(workspaceSlug);
  const isTeam = !!workspaceSlug && allowPermissions(TEAM, EUserPermissionsLevel.WORKSPACE, workspaceSlug);
  const {
    data: settings,
    error,
    mutate,
  } = useSWR(isTeam && isOn("ai") ? getAISettingsKey(workspaceSlug) : null, () => aiService.settings(workspaceSlug), {
    // Many buttons on one page ask for this
    dedupingInterval: 60_000,
    revalidateOnFocus: false,
  });

  const can = (feature: TAIFeature, where: { projectId?: string | null; clientId?: string } = {}): boolean => {
    if (!settings?.is_on || !settings.features.includes(feature)) return false;
    const { projectId, clientId } = where;
    if (clientId && settings.left_out_client_ids.includes(clientId)) return false;
    if (!projectId) return true;
    // The server helps only in projects this person is on the team of
    if (!allowPermissions(TEAM, EUserPermissionsLevel.PROJECT, workspaceSlug, projectId)) return false;
    const leftOutWithClient = settings.is_admin ? settings.left_out_with_client_project_ids : [];
    return ![...settings.left_out_project_ids, ...leftOutWithClient].includes(projectId);
  };

  return { settings, error, mutate, can };
};
