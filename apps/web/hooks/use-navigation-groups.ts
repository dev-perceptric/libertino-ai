/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useMemo } from "react";
import { useParams } from "next/navigation";
// plane imports
import { canHideNavigationItem, EUserPermissionsLevel, WORKSPACE_NAVIGATION_GROUPS } from "@plane/constants";
// hooks
import { useUserPermissions } from "@/hooks/store/user";
import { useWorkspaceNavigationPreferences } from "@/hooks/use-navigation-preferences";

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
        const order = (item: { key: string }) => preferences.items[item.key]?.sort_order ?? 0;
        return {
          key,
          labelTranslationKey,
          fixed: allowed.filter((item) => !canHideNavigationItem(item.key)),
          movable: allowed
            .filter((item) => canHideNavigationItem(item.key))
            .map((item) => ({
              ...item,
              isPinned: preferences.items[item.key]?.is_pinned ?? false,
              sortOrder: order(item),
            }))
            .toSorted((a, b) => a.sortOrder - b.sortOrder),
        };
      }),
    [allowPermissions, preferences, slug]
  );
};
