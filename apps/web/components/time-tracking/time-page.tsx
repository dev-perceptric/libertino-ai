/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useState } from "react";
import { observer } from "mobx-react";
import { useSearchParams } from "next/navigation";
// plane imports
import { Button } from "@makeplane/propel/components/button";
import { Tab, Tabs, TabsList } from "@makeplane/propel/components/tabs";
import { TimeTrackingOutline } from "@makeplane/propel/icons";
import { EUserPermissions, EUserPermissionsLevel } from "@plane/constants";
import { Breadcrumbs } from "@plane/blocks/breadcrumb";
import { Header } from "@plane/blocks/layout";
import { useTranslation } from "@plane/i18n";
// components
import { NotAuthorizedView } from "@/components/auth-screens/not-authorized-view";
import { BreadcrumbLink } from "@/components/common/breadcrumb-link";
import { AppHeader } from "@/components/core/app-header";
import { ContentWrapper } from "@/components/core/content-wrapper";
import { PageHead } from "@/components/core/page-title";
import { AskTimeOffButton } from "@/components/time-off/ask-button";
import { MyWeek } from "@/components/my-week/my-week";
// hooks
import { useWorkspace } from "@/hooks/store/use-workspace";
import { useUserPermissions } from "@/hooks/store/user";
import { useAppRouter } from "@/hooks/use-app-router";
import { useQueryParams } from "@/hooks/use-query-params";
// local imports
import { EveryoneTime } from "./everyone-time";
import { LogTimeDialog } from "./log-time-dialog";
import { ToFinish } from "./to-finish";

const TABS = ["week", "everyone"] as const;
/** In the address, so a link opens the right tab. */
const TAB_PARAM = "tab";

/** Everything about time: the reader's own week, and where the team's hours go. */
export const TimePage = observer(function TimePage(props: { workspaceSlug: string }) {
  const { workspaceSlug } = props;
  // states
  const [isLogOpen, setIsLogOpen] = useState(false);
  const [hasUnsaved, setHasUnsaved] = useState(false);
  // router
  const router = useAppRouter();
  const searchParams = useSearchParams();
  // store hooks
  const { currentWorkspace } = useWorkspace();
  const { workspaceUserInfo, allowPermissions } = useUserPermissions();
  // hooks
  const { updateQueryParams } = useQueryParams();
  const { t } = useTranslation();
  // derived values
  const canView = allowPermissions([EUserPermissions.ADMIN, EUserPermissions.MEMBER], EUserPermissionsLevel.WORKSPACE);
  const tab = TABS.find((value) => value === searchParams.get(TAB_PARAM)) ?? "week";
  const openLog = () => setIsLogOpen(true);

  if (workspaceUserInfo && !canView) return <NotAuthorizedView section="general" />;

  return (
    <>
      <PageHead title={currentWorkspace?.name ? `${currentWorkspace.name} - ${t("time.title")}` : undefined} />
      <LogTimeDialog workspaceSlug={workspaceSlug} isOpen={isLogOpen} onClose={() => setIsLogOpen(false)} />
      <AppHeader
        header={
          <Header>
            <Header.LeftItem>
              <Breadcrumbs>
                <Breadcrumbs.Item
                  component={
                    <BreadcrumbLink
                      label={t("time.title")}
                      icon={<TimeTrackingOutline className="size-4 text-tertiary" />}
                      isLast
                    />
                  }
                />
              </Breadcrumbs>
            </Header.LeftItem>
            <Header.RightItem>
              <AskTimeOffButton workspaceSlug={workspaceSlug} />
              <Button variant="primary" size="md" stretch="auto" label={t("time.form.log")} onClick={openLog} />
            </Header.RightItem>
          </Header>
        }
      />
      <ContentWrapper>
        <div className="flex flex-col gap-6 px-page-x py-6">
          <ToFinish workspaceSlug={workspaceSlug} />
          <Tabs
            variant="contained"
            stretch="auto"
            value={tab}
            onValueChange={(value) => {
              // eslint-disable-next-line no-alert
              if (hasUnsaved && !window.confirm(t("time_weeks.week.leave"))) return;
              router.replace(updateQueryParams({ paramsToAdd: { [TAB_PARAM]: String(value) } }));
            }}
          >
            <TabsList aria-label={t("time.title")}>
              {TABS.map((value) => (
                <Tab key={value} value={value} label={t(`time_weeks.tabs.${value}`)} />
              ))}
            </TabsList>
          </Tabs>
          {tab === "week" ? (
            <MyWeek workspaceSlug={workspaceSlug} onUnsavedChange={setHasUnsaved} />
          ) : (
            <EveryoneTime workspaceSlug={workspaceSlug} onLog={openLog} />
          )}
        </div>
      </ContentWrapper>
    </>
  );
});
