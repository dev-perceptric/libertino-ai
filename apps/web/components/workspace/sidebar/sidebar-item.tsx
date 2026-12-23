/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import type { ReactNode } from "react";
import { observer } from "mobx-react";
import Link from "next/link";
import { useParams, usePathname } from "next/navigation";
// plane imports
import type { IWorkspaceSidebarNavigationItem } from "@plane/constants";
import { EUserPermissionsLevel } from "@plane/constants";
import { useTranslation } from "@plane/i18n";
import { joinUrlPath } from "@plane/utils";
// components
import { ListItem, ListItemLabel } from "@makeplane/propel/components/list";
import { ListItemLink } from "@makeplane/propel/elements/list";
// hooks
import { useAppTheme } from "@/hooks/store/use-app-theme";
import { useUser, useUserPermissions } from "@/hooks/store/user";
import { useInvoiceAccess } from "@/hooks/use-invoices";
import { MODULE_OF_PAGE, useModules } from "@/hooks/use-modules";
import { useWorkspaceNavigationPreferences } from "@/hooks/use-navigation-preferences";
// components
import { NewRequestsCount } from "@/components/client-portal/team/new-requests-count";
// plane web imports
import { getSidebarNavigationItemIcon } from "@/components/workspace/sidebar/helper";

type Props = {
  item: IWorkspaceSidebarNavigationItem;
  additionalRender?: (itemKey: string, workspaceSlug: string) => ReactNode;
  additionalStaticItems?: string[];
};

export const SidebarItemBase = observer(function SidebarItemBase({
  item,
  additionalRender,
  additionalStaticItems,
}: Props) {
  const { t } = useTranslation();
  const pathname = usePathname();
  const { workspaceSlug } = useParams();
  const { allowPermissions } = useUserPermissions();
  const { isWorkspaceItemPinned } = useWorkspaceNavigationPreferences();
  const { data } = useUser();

  const { toggleSidebar, isExtendedSidebarOpened, toggleExtendedSidebar } = useAppTheme();

  const handleLinkClick = () => {
    if (window.innerWidth < 768) toggleSidebar();
    if (isExtendedSidebarOpened) toggleExtendedSidebar(false);
  };

  const staticItems = [
    "home",
    "pi_chat",
    "projects",
    "clients",
    "dashboards",
    "reports",
    "time",
    "budgets",
    "invoices",
    "your_work",
    "stickies",
    "drafts",
    ...(additionalStaticItems || []),
  ];
  const slug = workspaceSlug?.toString() || "";
  const { isOn } = useModules(slug);
  const { canView: hasInvoices } = useInvoiceAccess(slug);
  const pageModule = MODULE_OF_PAGE[item.key];

  if (pageModule && !isOn(pageModule)) return null;
  if (!allowPermissions(item.access, EUserPermissionsLevel.WORKSPACE, slug)) return null;
  // The page would only say that they can't see any
  if (item.key === "invoices" && !hasInvoices) return null;

  const isPinned = isWorkspaceItemPinned(item.key);
  if (!isPinned && !staticItems.includes(item.key)) return null;

  const itemHref =
    item.key === "your_work" && data?.id ? joinUrlPath(slug, item.href, data?.id) : joinUrlPath(slug, item.href);
  const icon = getSidebarNavigationItemIcon(item.key);

  return (
    <ListItem density="comfortable">
      <ListItemLink
        href={itemHref}
        render={<Link href={itemHref} />}
        onClick={handleLinkClick}
        aria-current={item.highlight(pathname, itemHref) ? "page" : undefined}
      >
        {icon}
        <ListItemLabel>{t(item.labelTranslationKey)}</ListItemLabel>
        {item.key === "clients" && <NewRequestsCount workspaceSlug={slug} />}
        {additionalRender?.(item.key, slug)}
      </ListItemLink>
    </ListItem>
  );
});
