/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useCallback } from "react";
import useSWR, { useSWRConfig } from "swr";
import useSWRInfinite from "swr/infinite";
// plane imports
import { EUserPermissions, EUserPermissionsLevel } from "@plane/constants";
import type { TRuleRuns, TRuleRunState } from "@plane/types";
// hooks
import { useUserPermissions } from "@/hooks/store/user";
import { useModules } from "@/hooks/use-modules";
// services
import { AutomationRulesService } from "@/services/automation-rules.service";

const rulesService = new AutomationRulesService();

const TEAM = [EUserPermissions.ADMIN, EUserPermissions.MEMBER];
const RUNS_PER_PAGE = 30;
/** Runs come in by themselves, so the list looks again now and then. */
const REFRESH_MS = 20_000;

/** Everything about rules starts with this, so one change can refresh all of it. */
const getPrefix = (workspaceSlug: string) => `AUTOMATION_RULES_${workspaceSlug}`;

/** Whether this person can read rules here. Guests and clients never load them. */
export const useRulesAccess = (workspaceSlug: string) => {
  const { workspaceUserInfo, allowPermissions } = useUserPermissions();
  const { isOn, isLoaded } = useModules(workspaceSlug);
  const isKnown = Boolean(workspaceUserInfo?.[workspaceSlug]) && isLoaded;
  const canView =
    isKnown && isOn("automations") && allowPermissions(TEAM, EUserPermissionsLevel.WORKSPACE, workspaceSlug);
  return { isKnown, canView };
};

/** The rules of a workspace, or the ones that work in one project. */
export const useAutomationRules = (workspaceSlug: string, projectId?: string) => {
  const { canView } = useRulesAccess(workspaceSlug);
  return useSWR(canView ? `${getPrefix(workspaceSlug)}_LIST_${projectId ?? "ALL"}` : null, () =>
    rulesService.list(workspaceSlug, projectId)
  );
};

/** One rule with everything its page needs. */
export const useAutomationRule = (workspaceSlug: string, ruleId: string | undefined) => {
  const { canView } = useRulesAccess(workspaceSlug);
  return useSWR(
    canView && ruleId ? `${getPrefix(workspaceSlug)}_RULE_${ruleId}` : null,
    () => rulesService.retrieve(workspaceSlug, ruleId ?? ""),
    // Coming back to the tab must not replace what's being changed
    { revalidateOnFocus: false, shouldRetryOnError: false }
  );
};

/** What the builder can offer. It only changes when modules are switched on or off. */
export const useRuleOptions = (workspaceSlug: string) => {
  const { canView } = useRulesAccess(workspaceSlug);
  return useSWR(
    canView ? `${getPrefix(workspaceSlug)}_OPTIONS` : null,
    () => rulesService.options(workspaceSlug),
    { revalidateOnFocus: false }
  );
};

export const useRuleRecipes = (workspaceSlug: string, projectId: string | undefined, canCreate: boolean) =>
  useSWR(canCreate ? `${getPrefix(workspaceSlug)}_RECIPES_${projectId ?? "ALL"}` : null, () =>
    rulesService.recipes(workspaceSlug, projectId)
  );

/** What a rule did, newest first. With a `parentId`, what it did with each record of a list. */
export const useRuleRuns = (workspaceSlug: string, ruleId: string, state?: TRuleRunState, parentId?: string) => {
  const { data, size, setSize, ...rest } = useSWRInfinite(
    (index: number, previous: TRuleRuns | null) =>
      previous && !previous.results.length
        ? null
        : `${getPrefix(workspaceSlug)}_RUNS_${ruleId}_${state ?? "ALL"}_${parentId ?? "TOP"}_${index}`,
    (key: string) =>
      rulesService.runs(workspaceSlug, ruleId, {
        state,
        parent: parentId,
        limit: RUNS_PER_PAGE,
        offset: Number(key.slice(key.lastIndexOf("_") + 1)) * RUNS_PER_PAGE,
      }),
    { revalidateAll: true, refreshInterval: REFRESH_MS }
  );
  const pages = data ?? [];
  // A new run moves the others down, so the same one can be on two pages
  const runs = [...new Map(pages.flatMap((page) => page.results).map((run) => [run.id, run])).values()];
  return {
    ...rest,
    runs: data ? runs : undefined,
    hasMore: size * RUNS_PER_PAGE < (pages.at(-1)?.total ?? 0),
    isLoadingMore: Boolean(data) && size > pages.length,
    loadMore: () => void setSize(size + 1),
  };
};

/** What rules did with one record. Lines of its history share the answer. */
export const useRecordRuns = (workspaceSlug: string, recordType: string, recordId: string | undefined) => {
  const { canView } = useRulesAccess(workspaceSlug);
  return useSWR(
    canView && recordId ? `${getPrefix(workspaceSlug)}_RECORD_${recordType}_${recordId}` : null,
    () => rulesService.recordRuns(workspaceSlug, recordType, recordId ?? ""),
    { shouldRetryOnError: false }
  );
};

/** The switch that pauses every rule at once. */
export const useAutomationSettings = (workspaceSlug: string) => {
  const { canView } = useRulesAccess(workspaceSlug);
  return useSWR(canView ? `${getPrefix(workspaceSlug)}_SETTINGS` : null, () => rulesService.settings(workspaceSlug));
};

/** Reads the lists of rules again after one of them changed. */
export const useRefreshRules = (workspaceSlug: string) => {
  const { mutate } = useSWRConfig();
  return useCallback(async () => {
    const prefix = getPrefix(workspaceSlug);
    await mutate(
      (key) =>
        typeof key === "string" &&
        [`${prefix}_LIST_`, `${prefix}_RECIPES_`, `${prefix}_SETTINGS`].some((start) => key.startsWith(start))
    );
  }, [mutate, workspaceSlug]);
};
