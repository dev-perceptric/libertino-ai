/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useCallback, useMemo } from "react";
import useSWR from "swr";
// plane imports
import { EUserPermissions, EUserPermissionsLevel } from "@plane/constants";
import type { TModuleKey, TModuleSwitches } from "@plane/types";
// hooks
import { useUserPermissions } from "@/hooks/store/user";
// services
import { ModuleSwitchesService } from "@/services/module-switches.service";

const moduleSwitchesService = new ModuleSwitchesService();

const TEAM = [EUserPermissions.ADMIN, EUserPermissions.MEMBER];

/** What counts for guests, who never load the switches, and until they're here. */
const ON_BY_DEFAULT: TModuleKey[] = ["projects", "clients", "time"];

/** The module behind an item of the workspace menu. Without one, the item is always there. */
export const MODULE_OF_PAGE: Record<string, TModuleKey | undefined> = {
  deals: "sales",
  clients: "clients",
  contacts: "clients",
  time: "time",
  budgets: "budgets",
  expenses: "budgets",
  reports: "reports",
  planning: "planning",
  time_off: "time_off",
  invoices: "billing",
};

/** Which parts of the app this workspace uses. */
export const useModules = (workspaceSlug: string) => {
  const { allowPermissions } = useUserPermissions();
  // While someone signs out or switches workspace, there's no workspace for a moment
  const canLoad = Boolean(workspaceSlug) && allowPermissions(TEAM, EUserPermissionsLevel.WORKSPACE, workspaceSlug);
  const { data, error, mutate } = useSWR(canLoad ? `MODULES_${workspaceSlug}` : null, () =>
    moduleSwitchesService.list(workspaceSlug)
  );
  const modules = data?.modules;
  const on = useMemo(
    () => new Set(modules ? modules.filter((module) => module.is_on).map((module) => module.key) : ON_BY_DEFAULT),
    [modules]
  );
  const isOn = useCallback((key: TModuleKey) => on.has(key), [on]);
  const setModules = useCallback((switches: TModuleSwitches) => mutate(switches, { revalidate: false }), [mutate]);

  return {
    modules,
    isOn,
    /** False while `isOn` is still a guess. Wait for it before you ask the API of a module, or it can answer 404. */
    isLoaded: !canLoad || Boolean(modules) || Boolean(error),
    setModules,
    error,
    mutate,
  };
};

/** True once it's certain that this module is on. For the keys of requests. */
export const useIsModuleOn = (workspaceSlug: string, key: TModuleKey) => {
  const { isOn, isLoaded } = useModules(workspaceSlug);
  return isLoaded && isOn(key);
};
