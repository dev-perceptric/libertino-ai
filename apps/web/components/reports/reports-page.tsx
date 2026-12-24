/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useEffect, useRef, useState } from "react";
import { observer } from "mobx-react";
import { useSearchParams } from "next/navigation";
// plane imports
import { Button } from "@makeplane/propel/components/button";
import { Icon } from "@makeplane/propel/components/icon";
import { Tab, Tabs, TabsList } from "@makeplane/propel/components/tabs";
import { AddOutline, AnalyticsOutline } from "@makeplane/propel/icons";
import { Breadcrumbs } from "@plane/blocks/breadcrumb";
import { EmptyStateCompact, EmptyStateDetailed } from "@plane/blocks/empty-state";
import { Header } from "@plane/blocks/layout";
import { setToast } from "@plane/blocks/toast";
import { useTranslation } from "@plane/i18n";
// components
import { AnswersGrid } from "@/components/answers/answers-grid";
import { NotAuthorizedView } from "@/components/auth-screens/not-authorized-view";
import { PortalListLoader, PortalLoadError } from "@/components/client-portal/portal/load-states";
import { ClientReportsLink } from "@/components/client-reports/reports-link";
import { BreadcrumbLink } from "@/components/common/breadcrumb-link";
import { AppHeader } from "@/components/core/app-header";
import { ContentWrapper } from "@/components/core/content-wrapper";
import { PageHead } from "@/components/core/page-title";
// hooks
import { useWorkspace } from "@/hooks/store/use-workspace";
import { useUserPermissions } from "@/hooks/store/user";
import { useAppRouter } from "@/hooks/use-app-router";
import { useReloadReports, useReports } from "@/hooks/use-reports";
// services
import { ReportsService } from "@/services/reports.service";
// local imports
import { getReportUrl } from "./helper";
import { NewReportWizard } from "./new-report-wizard";
import { ReportList } from "./report-row";
import { ScheduleDialog } from "./schedule-dialog";
import { StoppedBanners } from "./stopped-banner";

const reportsService = new ReportsService();

const PAGE = 50;
const TABS = ["all", "mine", "unused"] as const;
type TTab = (typeof TABS)[number];

const EMPTY_TEXTS: Record<TTab, string> = { all: "empty", mine: "mine_empty", unused: "unused_empty" };

const STILL_WAITING = 202;
const HAS_ENDED = 410;

/** The link in the email about a big file ends up here. */
const useLinkedDownload = (workspaceSlug: string) => {
  const router = useAppRouter();
  const exportId = useSearchParams().get("download");
  const { t } = useTranslation();
  // refs
  const started = useRef<string | null>(null);

  useEffect(() => {
    if (!exportId || started.current === exportId) return;
    started.current = exportId;

    const download = async () => {
      const url = reportsService.exportUrl(workspaceSlug, exportId);
      try {
        const response = await fetch(url, { redirect: "manual", credentials: "include" });
        // It goes on to the file, which this page can't read but the browser can save
        if (response.type === "opaqueredirect") {
          setToast({ type: "success", title: t("reports.download.started") });
          window.location.assign(url);
          return;
        }
        if (response.status === STILL_WAITING) {
          setToast({
            type: "info",
            title: t("reports.download.waiting"),
            message: t("reports.download.waiting_description"),
          });
          return;
        }
        setToast({
          type: "error",
          title: t("reports.download.failed"),
          message: t(response.status === HAS_ENDED ? "reports.download.ended" : "reports.download.not_found"),
        });
      } catch {
        setToast({
          type: "error",
          title: t("reports.download.failed"),
          message: t("client_portal.common.try_again"),
        });
      }
    };

    void download();
    // Loading the page again shouldn't download it again
    router.replace(getReportUrl(workspaceSlug));
  }, [exportId, router, t, workspaceSlug]);
};

/** Every report someone can open, with the ones nobody uses anymore a tab away. */
export const ReportsPage = observer(function ReportsPage(props: { workspaceSlug: string }) {
  const { workspaceSlug } = props;
  // states
  const [tab, setTab] = useState<TTab>("all");
  const [limit, setLimit] = useState(PAGE);
  const [isMaking, setIsMaking] = useState(false);
  const [takingOver, setTakingOver] = useState<{ id: string; name: string } | undefined>();
  // hooks
  const { t } = useTranslation();
  const { currentWorkspace } = useWorkspace();
  const { workspaceUserInfo } = useUserPermissions();
  const { data: list, error, mutate, isLoading, canView } = useReports(workspaceSlug, { show: tab, limit });
  const reloadReports = useReloadReports();
  useLinkedDownload(workspaceSlug);

  if (workspaceUserInfo && !canView) return <NotAuthorizedView section="general" />;

  const isFirstTime = tab === "all" && list?.total === 0;

  const renderList = () => {
    if (!list) return error ? <PortalLoadError onRetry={() => void mutate()} /> : <PortalListLoader />;
    if (list.total === 0)
      return (
        <EmptyStateCompact
          assetKey="chart"
          title={t(`reports.${EMPTY_TEXTS[tab]}.title`)}
          description={t(`reports.${EMPTY_TEXTS[tab]}.description`)}
          rootClassName="py-16"
        />
      );
    return (
      <>
        <ReportList workspaceSlug={workspaceSlug} reports={list.results} />
        {list.results.length < list.total && (
          <span className="self-center">
            <Button
              variant="secondary"
              size="md"
              stretch="auto"
              label={t("time.report.show_more")}
              loading={isLoading}
              onClick={() => setLimit(limit + PAGE)}
            />
          </span>
        )}
      </>
    );
  };

  return (
    <>
      <PageHead title={currentWorkspace?.name ? `${currentWorkspace.name} - ${t("reports.title")}` : undefined} />
      <NewReportWizard workspaceSlug={workspaceSlug} isOpen={isMaking} onClose={() => setIsMaking(false)} />
      <AppHeader
        header={
          <Header>
            <Header.LeftItem>
              <Breadcrumbs>
                <Breadcrumbs.Item
                  component={
                    <BreadcrumbLink
                      label={t("reports.title")}
                      icon={<AnalyticsOutline className="size-4 text-tertiary" />}
                      isLast
                    />
                  }
                />
              </Breadcrumbs>
            </Header.LeftItem>
            <Header.RightItem>
              {!isFirstTime && (
                <Button
                  variant="primary"
                  size="md"
                  stretch="auto"
                  icon={<Icon icon={AddOutline} />}
                  label={t("reports.new")}
                  onClick={() => setIsMaking(true)}
                />
              )}
            </Header.RightItem>
          </Header>
        }
      />
      <ContentWrapper>
        <div className="flex min-h-full flex-col gap-6 px-page-x py-6">
          <AnswersGrid workspaceSlug={workspaceSlug} />
          <ClientReportsLink workspaceSlug={workspaceSlug} />
          {isFirstTime ? (
            <EmptyStateDetailed
              align="center"
              assetKey="chart"
              title={t("reports.empty.title")}
              description={t("reports.empty.description")}
              actions={[{ label: t("reports.new"), variant: "primary", onClick: () => setIsMaking(true) }]}
            />
          ) : (
            <>
              <StoppedBanners
                stopped={list?.stopped ?? []}
                onTakeOver={({ report_id, name }) => setTakingOver({ id: report_id, name })}
              />
              <Tabs
                variant="contained"
                stretch="auto"
                value={tab}
                onValueChange={(value) => {
                  setTab(value as TTab);
                  setLimit(PAGE);
                }}
              >
                <TabsList aria-label={t("reports.tabs.label")}>
                  {TABS.map((value) => (
                    <Tab key={value} value={value} label={t(`reports.tabs.${value}`)} />
                  ))}
                </TabsList>
              </Tabs>
              {renderList()}
            </>
          )}
        </div>
      </ContentWrapper>
      {takingOver && (
        <ScheduleDialog
          workspaceSlug={workspaceSlug}
          report={takingOver}
          title={t("reports.send.take_over_title", { name: takingOver.name })}
          isOpen
          onClose={() => setTakingOver(undefined)}
          onSaved={() => void reloadReports()}
        />
      )}
    </>
  );
});
