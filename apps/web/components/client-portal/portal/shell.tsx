/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import type { ReactNode } from "react";
import { observer } from "mobx-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
// plane imports
import { AnchorButton } from "@makeplane/propel/components/anchor-button";
import { Avatar } from "@makeplane/propel/components/avatar";
import { Banner } from "@makeplane/propel/components/banner";
import { Icon } from "@makeplane/propel/components/icon";
import { IconButton } from "@makeplane/propel/elements/icon-button";
import { ListItem, ListItemLabel } from "@makeplane/propel/components/list";
import { ListItemLink } from "@makeplane/propel/elements/list";
import {
  Menu,
  MenuContent,
  MenuItem,
  MenuRadioGroup,
  MenuRadioItem,
  MenuSeparator,
  MenuSubmenu,
  MenuSubmenuContent,
  MenuSubmenuTrigger,
  MenuTrigger,
} from "@makeplane/propel/components/menu";
import { Tabs, TabsList } from "@makeplane/propel/components/tabs";
import {
  AddWorkItemOutline,
  GlobeOutline,
  FileOutline,
  HomeOutline,
  LogOutOutline,
  PagesOutline,
  PieOutline,
  ReceiptOutline,
  WorkItemsOutline,
} from "@makeplane/propel/icons";
import { Button } from "@makeplane/propel/elements/button";
import { SUPPORTED_LANGUAGES, useTranslation } from "@plane/i18n";
import { setToast } from "@plane/blocks/toast";
import { getFileURL } from "@plane/utils";
// components
import { UnderlineTabLink } from "@/components/navigation/underline-tab-link";
import { WorkspaceLogo } from "@/components/workspace/logo";
// hooks
import { useUser, useUserProfile } from "@/hooks/store/user";
// local imports
import { usePortal } from "./context";

const ALWAYS_THERE = new Set(["home", "requests", "files"]);

const useNavigation = () => {
  const { slug, portal, getPath } = usePortal();
  const pathname = usePathname();
  const { t } = useTranslation();
  const base = `/portal/${slug}`;
  const isUnder = (path: string) => `${pathname}/`.startsWith(`${base}/${path}`);

  const pages = [
    {
      key: "home",
      icon: HomeOutline,
      label: t("client_portal.home.title"),
      href: getPath(),
      isActive: !["requests", "files", "documents", "reports", "budget", "invoices"].some(isUnder),
    },
    {
      key: "requests",
      icon: WorkItemsOutline,
      label: t("client_portal.requests.title"),
      href: getPath("requests"),
      isActive: isUnder("requests"),
    },
    {
      key: "files",
      icon: FileOutline,
      label: t("client_portal.files.title"),
      href: getPath("files"),
      isActive: isUnder("files"),
    },
    {
      key: "documents",
      icon: PagesOutline,
      label: t("shared_pages.documents.title"),
      href: getPath("documents"),
      isActive: isUnder("documents") || isUnder("reports"),
    },
    {
      key: "budget",
      icon: PieOutline,
      label: t("portal_budget.title"),
      href: getPath("budget"),
      isActive: isUnder("budget"),
    },
    {
      key: "invoices",
      icon: ReceiptOutline,
      label: t("portal_invoices.title"),
      href: getPath("invoices"),
      isActive: isUnder("invoices"),
    },
  ];
  // The rest shows up once there's something to see
  return pages.filter(({ key }) => ALWAYS_THERE.has(key) || portal.sections.includes(key));
};

const PortalUserMenu = observer(function PortalUserMenu() {
  const { portal } = usePortal();
  // store hooks
  const { signOut } = useUser();
  const { data: profile, updateUserProfile } = useUserProfile();
  // plane hooks
  const { t } = useTranslation();
  // derived values
  const { name, email, avatar_url } = portal.user;

  const handleSignOut = () => {
    signOut().catch(() =>
      setToast({
        type: "error",
        title: t("auth.sign_out.toast.error.title"),
        message: t("auth.sign_out.toast.error.message"),
      })
    );
  };

  const handleLanguageChange = (language: string) => {
    updateUserProfile({ language }).catch(() =>
      setToast({
        type: "error",
        title: t("client_portal.common.language_not_saved"),
        message: t("client_portal.common.try_again"),
      })
    );
  };

  return (
    <Menu>
      <MenuTrigger
        render={
          <IconButton
            variant="ghost"
            size="md"
            aria-label={t("aria_labels.projects_sidebar.open_user_menu")}
            render={<button type="button" className="data-popup-open:bg-layer-transparent-active" />}
          >
            <Avatar alt={name} fallback={name[0]?.toUpperCase()} src={getFileURL(avatar_url ?? "")} size="xs" />
          </IconButton>
        }
      />
      <MenuContent side="bottom" align="end">
        <div className="flex w-60 max-w-full flex-col px-3 py-2">
          <p className="truncate text-body-sm-medium text-primary">{name}</p>
          <p className="truncate text-caption-md-regular text-tertiary">{email}</p>
        </div>
        <MenuSeparator />
        {/* Clients never see the app's settings, so this is their only place to switch */}
        <MenuSubmenu>
          <MenuSubmenuTrigger icon={<Icon icon={GlobeOutline} />} label={t("language")} />
          <MenuSubmenuContent>
            <MenuRadioGroup value={profile?.language ?? "en"} onValueChange={handleLanguageChange}>
              {SUPPORTED_LANGUAGES.map((language) => (
                <MenuRadioItem key={language.value} value={language.value} label={language.label} />
              ))}
            </MenuRadioGroup>
          </MenuSubmenuContent>
        </MenuSubmenu>
        <MenuSeparator />
        <MenuItem variant="danger" icon={<Icon icon={LogOutOutline} />} label={t("sign_out")} onClick={handleSignOut} />
      </MenuContent>
    </Menu>
  );
});

/** The app's frame with a client's places in it: the bar on top, the menu beside, the page in the middle. */
export function PortalShell(props: { children: ReactNode }) {
  const { children } = props;
  // hooks
  const { slug, portal, preview, getPath } = usePortal();
  const { t } = useTranslation();
  const navigation = useNavigation();
  // derived values
  const canRequest = !preview && portal.companies.some((company) => company.request_types.length > 0);
  const companyName = portal.companies.map((company) => company.name).join(", ");

  return (
    <div className="relative flex size-full flex-col overflow-hidden bg-canvas">
      {preview && (
        <Banner
          placement="page"
          variant="info"
          title={t("client_portal.preview.title", { company: companyName })}
          description={t("client_portal.preview.description")}
          actions={
            <AnchorButton
              variant="secondary"
              size="md"
              label={t("client_portal.preview.back")}
              render={<Link href={`/${slug}/clients/${preview}/`} />}
            />
          }
        />
      )}
      <div className="z-27 flex min-h-10 w-full items-center justify-between gap-2 px-3.5">
        <Link
          href={getPath()}
          className="flex min-w-0 items-center gap-2 rounded-md px-1 py-0.5 outline-none focus-visible:outline-2 focus-visible:outline-accent-strong focus-visible:outline-solid"
        >
          <WorkspaceLogo logo={portal.logo_url} name={portal.name} />
          <span className="truncate text-body-sm-medium text-primary">{portal.name}</span>
        </Link>
        {!preview && <PortalUserMenu />}
      </div>
      <div className="relative min-h-0 w-full flex-1 px-2 pb-2">
        <div className="relative flex size-full flex-col overflow-hidden rounded-lg border border-subtle bg-surface-1 md:flex-row">
          <aside className="hidden w-[250px] shrink-0 flex-col gap-3 border-r border-subtle px-3 pt-2.5 md:flex">
            <span className="truncate px-1 py-1 text-body-md-medium text-primary">{companyName}</span>
            {canRequest && (
              <Button variant="secondary" size="lg" stretch="full" render={<Link href={getPath("requests/new")} />}>
                <span className="flex w-full items-center justify-start gap-2">
                  <AddWorkItemOutline className="size-4" />
                  <span className="truncate text-body-sm-medium">{t("client_portal.request.new")}</span>
                </span>
              </Button>
            )}
            <nav aria-label={portal.name} className="flex flex-col gap-0.5">
              {navigation.map((item) => (
                <ListItem key={item.key} density="comfortable">
                  <ListItemLink
                    href={item.href}
                    render={<Link href={item.href} />}
                    aria-current={item.isActive ? "page" : undefined}
                  >
                    <item.icon className="size-4 flex-shrink-0" />
                    <ListItemLabel>{item.label}</ListItemLabel>
                  </ListItemLink>
                </ListItem>
              ))}
            </nav>
          </aside>
          <nav aria-label={portal.name} className="shrink-0 overflow-x-auto border-b border-subtle px-3 pt-1 md:hidden">
            <Tabs variant="underline" value={navigation.find((item) => item.isActive)?.key ?? null}>
              <TabsList>
                {navigation.map((item) => (
                  <UnderlineTabLink key={item.key} value={item.key} to={item.href} label={item.label} />
                ))}
              </TabsList>
            </Tabs>
          </nav>
          <main className="relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">{children}</main>
        </div>
      </div>
    </div>
  );
}
