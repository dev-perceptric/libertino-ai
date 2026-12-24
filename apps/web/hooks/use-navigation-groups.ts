/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useCallback, useMemo } from "react";
import { sortBy } from "lodash-es";
import { useParams } from "next/navigation";
// plane imports
import { canHideNavigationItem, EUserPermissionsLevel, WORKSPACE_NAVIGATION_GROUPS } from "@plane/constants";
// hooks
import { useUserPermissions } from "@/hooks/store/user";
import { MODULE_OF_PAGE, useModules } from "@/hooks/use-modules";
import { useMoneyAccess } from "@/hooks/use-money-access";
import { useWorkspaceNavigationPreferences } from "@/hooks/use-navigation-preferences";

/** Pages that would only say someone can't see amounts. */
const ABOUT_MONEY: ReadonlySet<string> = new Set(["deals", "invoices"]);

/** Whether a page has something for this person: its module is on, and they see the amounts it's about. */
export const useIsPageOn = (workspaceSlug: string): ((key: string) => boolean) => {
  const { isOn } = useModules(workspaceSlug);
  const { seesSome } = useMoneyAccess(workspaceSlug);
  return useCallback(
    (key: string) => {
      const pageModule = MODULE_OF_PAGE[key];
      return (!pageModule || isOn(pageModule)) && (!ABOUT_MONEY.has(key) || seesSome);
    },
    [isOn, seesSome]
  );
};

/**
 * The menu groups with the pages this person can open. Pages that always stay keep their place at the top, and the
 * others follow in the order someone put them in.
 */
export const useNavigationGroups = () => {
  const { workspaceSlug } = useParams();
  // hooks
  const { allowPermissions } = useUserPermissions();
  const { preferences } = useWorkspaceNavigationPreferences();
  const slug = workspaceSlug?.toString() ?? "";

  return useMemo(
    () =>
      WORKSPACE_NAVIGATION_GROUPS.map(({ key, labelTranslationKey, items }) => {
        const allowed = items.filter(({ access }) => allowPermissions(access, EUserPermissionsLevel.WORKSPACE, slug));
        const movable = allowed
          .filter((item) => canHideNavigationItem(item.key))
          .map((item) => {
            const preference = preferences.items[item.key];
            return Object.assign({}, item, {
              isPinned: preference?.is_pinned ?? false,
              sortOrder: preference?.sort_order ?? 0,
            });
          });
        return {
          key,
          labelTranslationKey,
          fixed: allowed.filter((item) => !canHideNavigationItem(item.key)),
          movable: sortBy(movable, "sortOrder"),
        };
      }),
    [allowPermissions, preferences, slug]
  );
};
