/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { observer } from "mobx-react";
import { useRouter } from "next/navigation";
// plane imports
import { Button } from "@makeplane/propel/components/button";
import { Tab, Tabs, TabsList } from "@makeplane/propel/components/tabs";
import { CalendarOutline } from "@makeplane/propel/icons";
import { Breadcrumbs } from "@plane/blocks/breadcrumb";
import { Header } from "@plane/blocks/layout";
import { EUserPermissions, EUserPermissionsLevel } from "@plane/constants";
import { useTranslation } from "@plane/i18n";
// components
import { NotAuthorizedView } from "@/components/auth-screens/not-authorized-view";
import { BreadcrumbLink } from "@/components/common/breadcrumb-link";
import { AppHeader } from "@/components/core/app-header";
import { ContentWrapper } from "@/components/core/content-wrapper";
import { PageHead } from "@/components/core/page-title";
// hooks
import { useWorkspace } from "@/hooks/store/use-workspace";
import { useUserPermissions } from "@/hooks/store/user";
import { useIsTimeOffDecider } from "@/hooks/use-time-off";
// local imports
import { MyTimeOff } from "./my-time-off";
import { RequestDialog } from "./request-dialog";
import { RequestPanel } from "./request-panel";
import { RequestsTab } from "./requests-tab";
import { FirstSteps } from "./settings/first-steps";
import { SickButton } from "./sick-button";
import { TeamMonth } from "./team-month";
import { useTimeOffAddress } from "./use-address";
import type { TTimeOffTab } from "./use-address";

const TEAM = [EUserPermissions.ADMIN, EUserPermissions.MEMBER];

/** Holidays, sick days and other days away: your own, everyone's, and what people ask you for. */
export const TimeOffPage = observer(function TimeOffPage(props: { workspaceSlug: string }) {
  const { workspaceSlug } = props;
  // store hooks
  const { currentWorkspace } = useWorkspace();
  const { workspaceUserInfo, allowPermissions } = useUserPermissions();
  // hooks
  const router = useRouter();
  const address = useTimeOffAddress(workspaceSlug);
  const isDecider = useIsTimeOffDecider(workspaceSlug);
  const { t } = useTranslation();
  // derived values
  const canView = allowPermissions(TEAM, EUserPermissionsLevel.WORKSPACE, workspaceSlug);
  const isAdmin = allowPermissions([EUserPermissions.ADMIN], EUserPermissionsLevel.WORKSPACE, workspaceSlug);
  // A link to the requests from someone who decided for others until yesterday
  const tab = address.tab === "requests" && !isDecider ? "mine" : address.tab;
  if (workspaceUserInfo && !canView) return <NotAuthorizedView section="general" />;

  const ask = () => router.push(address.getAddress({ ask: "1" }));
  const tabs: { value: TTimeOffTab; label: string }[] = [
    { value: "mine", label: t("time_off.tabs.mine") },
    { value: "team", label: t("time_off.tabs.team") },
    ...(isDecider ? [{ value: "requests" as const, label: t("time_off.tabs.requests") }] : []),
  ];

  return (
    <>
      <PageHead title={currentWorkspace?.name ? `${currentWorkspace.name} - ${t("time_off.title")}` : undefined} />
      <AppHeader
        header={
          <Header>
            <Header.LeftItem>
              <Breadcrumbs>
                <Breadcrumbs.Item
                  component={
                    <BreadcrumbLink
                      label={t("time_off.title")}
                      icon={<CalendarOutline className="size-4 text-tertiary" />}
                      isLast
                    />
                  }
                />
              </Breadcrumbs>
            </Header.LeftItem>
            <Header.RightItem>
              <span className="hidden md:block">
                <SickButton workspaceSlug={workspaceSlug} />
              </span>
              <span className="hidden sm:block">
                <Button variant="primary" size="md" stretch="auto" label={t("time_off.ask")} onClick={ask} />
              </span>
              {/* A phone only has room for one word next to the title */}
              <span className="sm:hidden">
                <Button variant="primary" size="md" stretch="auto" label={t("time_off.ask_short")} onClick={ask} />
              </span>
            </Header.RightItem>
          </Header>
        }
      />
      <ContentWrapper>
        <div className="mx-auto flex w-full max-w-250 flex-1 flex-col gap-6 px-page-x py-6">
          {isAdmin && <FirstSteps workspaceSlug={workspaceSlug} canOpen={!address.isAsking && !address.requestId} />}
          <Tabs
            variant="contained"
            stretch="auto"
            value={tab}
            onValueChange={(value: TTimeOffTab) => router.push(address.getAddress({ tab: value }))}
          >
            <TabsList aria-label={t("time_off.title")}>
              {tabs.map(({ value, label }) => (
                <Tab key={value} value={value} label={label} />
              ))}
            </TabsList>
          </Tabs>
          {tab === "mine" && <MyTimeOff workspaceSlug={workspaceSlug} address={address} onAsk={ask} />}
          {tab === "team" && <TeamMonth workspaceSlug={workspaceSlug} address={address} />}
          {tab === "requests" && <RequestsTab workspaceSlug={workspaceSlug} address={address} />}
        </div>
      </ContentWrapper>
      <RequestDialog workspaceSlug={workspaceSlug} isOpen={address.isAsking} onClose={address.close} />
      <RequestPanel workspaceSlug={workspaceSlug} requestId={address.requestId} onClose={address.close} />
    </>
  );
});
