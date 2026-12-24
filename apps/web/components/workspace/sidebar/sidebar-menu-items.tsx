/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import React, { useMemo } from "react";
import { observer } from "mobx-react";
import { useParams } from "next/navigation";
import { Collapsible } from "@makeplane/propel/components/collapsible";
import { MoreHorizontalOutline } from "@makeplane/propel/icons";
// plane imports
import type { IWorkspaceSidebarNavigationItem } from "@plane/constants";
import {
  WORKSPACE_SIDEBAR_STATIC_NAVIGATION_ITEMS,
  WORKSPACE_SIDEBAR_STATIC_NAVIGATION_ITEMS_LINKS,
} from "@plane/constants";
import { useTranslation } from "@plane/i18n";
// components
import { ListItem, ListItemLabel } from "@makeplane/propel/components/list";
import { ListItemButton } from "@makeplane/propel/elements/list";
// store hooks
import { useAppTheme } from "@/hooks/store/use-app-theme";
import useLocalStorage from "@/hooks/use-local-storage";
import { useIsPageOn, useNavigationGroups } from "@/hooks/use-navigation-groups";
import { usePersonalNavigationPreferences } from "@/hooks/use-navigation-preferences";
import { SidebarItemBase } from "./sidebar-item";

/** Pages that belong together, under a title that folds them away. */
const SidebarGroup = observer(function SidebarGroup(props: {
  id: string;
  title: string;
  items: IWorkspaceSidebarNavigationItem[];
}) {
  const { id, title, items } = props;
  const { setValue: setIsOpen, storedValue: isOpen } = useLocalStorage<boolean>(`is_menu_group_open_${id}`, true);

  return (
    <Collapsible
      placement="sidebar"
      open={!!isOpen}
      onOpenChange={setIsOpen}
      trigger={<span className="text-body-xs-semibold whitespace-nowrap text-tertiary">{title}</span>}
    >
      <div className="flex w-full flex-col gap-px">
        {items.map((item) => (
          <SidebarItemBase key={item.key} item={item} />
        ))}
      </div>
    </Collapsible>
  );
});

export const SidebarMenuItems = observer(function SidebarMenuItems() {
  const { workspaceSlug } = useParams();
  // store hooks
  const { isExtendedSidebarOpened, toggleExtendedSidebar } = useAppTheme();
  // hooks
  const { preferences: personalPreferences } = usePersonalNavigationPreferences();
  const groups = useNavigationGroups();
  const isPageOn = useIsPageOn(workspaceSlug?.toString() ?? "");
  // translation
  const { t } = useTranslation();

  // Filter static navigation items based on personal preferences
  const filteredStaticNavigationItems = useMemo(() => {
    const items = [...WORKSPACE_SIDEBAR_STATIC_NAVIGATION_ITEMS_LINKS];
    const personalItems: Array<(typeof items)[0] & { sort_order: number }> = [];

    // Add personal items based on preferences with their sort_order
    const stickiesItem = WORKSPACE_SIDEBAR_STATIC_NAVIGATION_ITEMS["stickies"];
    if (personalPreferences.items.stickies?.enabled && stickiesItem) {
      personalItems.push({
        ...stickiesItem,
        sort_order: personalPreferences.items.stickies.sort_order,
      });
    }
    if (personalPreferences.items.your_work?.enabled && WORKSPACE_SIDEBAR_STATIC_NAVIGATION_ITEMS["your-work"]) {
      personalItems.push({
        ...WORKSPACE_SIDEBAR_STATIC_NAVIGATION_ITEMS["your-work"],
        sort_order: personalPreferences.items.your_work.sort_order,
      });
    }
    if (personalPreferences.items.drafts?.enabled && WORKSPACE_SIDEBAR_STATIC_NAVIGATION_ITEMS["drafts"]) {
      personalItems.push({
        ...WORKSPACE_SIDEBAR_STATIC_NAVIGATION_ITEMS["drafts"],
        sort_order: personalPreferences.items.drafts.sort_order,
      });
    }

    // Sort personal items by sort_order
    personalItems.sort((a, b) => a.sort_order - b.sort_order);

    // Merge static items with sorted personal items
    return [...items, ...personalItems];
  }, [personalPreferences]);

  return (
    <>
      <div className="flex w-full flex-col gap-px">
        {filteredStaticNavigationItems.map((item, _index) => (
          // oxlint-disable-next-line react/no-array-index-key
          <SidebarItemBase key={`static_${_index}`} item={item} />
        ))}
      </div>
      {groups.map(({ key, labelTranslationKey, fixed, movable }) => {
        // Without its pages, the name of a group would stand there alone
        const items = [...fixed, ...movable.filter(({ isPinned }) => isPinned)].filter((item) => isPageOn(item.key));
        return items.length > 0 && <SidebarGroup key={key} id={key} title={t(labelTranslationKey)} items={items} />;
      })}
      <ListItem density="comfortable">
        <ListItemButton
          type="button"
          onClick={() => toggleExtendedSidebar()}
          id="extended-sidebar-toggle"
          aria-label={t(
            isExtendedSidebarOpened
              ? "aria_labels.projects_sidebar.close_extended_sidebar"
              : "aria_labels.projects_sidebar.open_extended_sidebar"
          )}
        >
          <MoreHorizontalOutline className="size-4 flex-shrink-0" />
          <ListItemLabel>{isExtendedSidebarOpened ? t("sidebar.hide") : t("sidebar.more")}</ListItemLabel>
        </ListItemButton>
      </ListItem>
    </>
  );
});
