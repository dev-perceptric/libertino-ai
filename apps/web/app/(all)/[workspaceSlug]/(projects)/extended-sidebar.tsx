/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useCallback, useRef } from "react";
import { observer } from "mobx-react";
import { useParams } from "next/navigation";
// plane imports
import type { EUserWorkspaceRoles } from "@plane/types";
// hooks
import { useAppTheme } from "@/hooks/store/use-app-theme";
import { useNavigationGroups } from "@/hooks/use-navigation-groups";
import { useWorkspaceNavigationPreferences } from "@/hooks/use-navigation-preferences";
// components
import { ExtendedSidebarItem } from "@/components/workspace/sidebar/extended-sidebar-item";
import { ExtendedSidebarWrapper } from "./extended-sidebar-wrapper";

export const ExtendedAppSidebar = observer(function ExtendedAppSidebar() {
  // refs
  const extendedSidebarRef = useRef<HTMLDivElement | null>(null);
  // routers
  const { workspaceSlug } = useParams();
  // store hooks
  const { isExtendedSidebarOpened, toggleExtendedSidebar } = useAppTheme();
  const { updateWorkspaceItemSortOrder } = useWorkspaceNavigationPreferences();
  const groups = useNavigationGroups();

  // Group by group, the way the menu shows them. Inside a group the pinned ones come first
  const sortedNavigationItems = groups.flatMap(({ key: group, movable }) =>
    movable
      .map((item) => ({ ...item, group, sort_order: item.sortOrder }))
      .toSorted((a, b) => Number(b.isPinned) - Number(a.isPinned) || a.sort_order - b.sort_order)
  );

  const sortedNavigationItemsKeys = sortedNavigationItems.map((item) => item.key);

  // oxlint-disable-next-line unicorn/consistent-function-scoping
  const orderNavigationItem = (
    sourceIndex: number,
    destinationIndex: number,
    navigationList: {
      sort_order: number;
      key: string;
      labelTranslationKey: string;
      href: string;
      access: EUserWorkspaceRoles[];
    }[]
  ): number | undefined => {
    if (sourceIndex < 0 || destinationIndex < 0 || navigationList.length <= 0) return undefined;

    let updatedSortOrder: number | undefined = undefined;
    const sortOrderDefaultValue = 10000;

    if (destinationIndex === 0) {
      // updating project at the top of the project
      const currentSortOrder = navigationList[destinationIndex].sort_order || 0;
      updatedSortOrder = currentSortOrder - sortOrderDefaultValue;
    } else if (destinationIndex === navigationList.length) {
      // updating project at the bottom of the project
      const currentSortOrder = navigationList[destinationIndex - 1].sort_order || 0;
      updatedSortOrder = currentSortOrder + sortOrderDefaultValue;
    } else {
      // updating project in the middle of the project
      const destinationTopProjectSortOrder = navigationList[destinationIndex - 1].sort_order || 0;
      const destinationBottomProjectSortOrder = navigationList[destinationIndex].sort_order || 0;
      const updatedValue = (destinationTopProjectSortOrder + destinationBottomProjectSortOrder) / 2;
      updatedSortOrder = updatedValue;
    }

    return updatedSortOrder;
  };

  const handleOnNavigationItemDrop = (
    sourceId: string | undefined,
    destinationId: string | undefined,
    shouldDropAtEnd: boolean
  ) => {
    if (!sourceId || !destinationId || !workspaceSlug) return;
    if (sourceId === destinationId) return;

    // A page stays in its own group. Dropped outside of it, it goes to the nearest end
    const group = sortedNavigationItems.find(({ key }) => key === sourceId)?.group;
    const items = sortedNavigationItems.filter((item) => item.group === group);
    const keys = items.map(({ key }) => key);
    const isBelow = sortedNavigationItemsKeys.indexOf(destinationId) > sortedNavigationItemsKeys.indexOf(sourceId);
    const outside = isBelow ? keys.length : 0;
    const destinationIndex = keys.includes(destinationId)
      ? shouldDropAtEnd
        ? keys.length
        : keys.indexOf(destinationId)
      : outside;

    const updatedSortOrder = orderNavigationItem(keys.indexOf(sourceId), destinationIndex, items);

    if (updatedSortOrder != undefined) updateWorkspaceItemSortOrder(sourceId, updatedSortOrder);
  };

  const handleClose = useCallback(() => toggleExtendedSidebar(false), [toggleExtendedSidebar]);

  return (
    <ExtendedSidebarWrapper
      isExtendedSidebarOpened={!!isExtendedSidebarOpened}
      extendedSidebarRef={extendedSidebarRef}
      handleClose={handleClose}
      excludedElementId="extended-sidebar-toggle"
    >
      {sortedNavigationItems.map((item, index) => (
        <ExtendedSidebarItem
          key={item.key}
          item={item}
          isLastChild={index === sortedNavigationItems.length - 1}
          handleOnNavigationItemDrop={handleOnNavigationItemDrop}
        />
      ))}
    </ExtendedSidebarWrapper>
  );
});
