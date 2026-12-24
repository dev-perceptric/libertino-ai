/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useState } from "react";
import { observer } from "mobx-react";
// plane imports
import { EUserPermissions, EUserPermissionsLevel } from "@plane/constants";
import { Button } from "@makeplane/propel/components/button";
import { Icon } from "@makeplane/propel/components/icon";
import { SelectField } from "@makeplane/propel/components/select-field";
import { Tab, Tabs, TabsList } from "@makeplane/propel/components/tabs";
import { AddOutline, AnalyticsOutline } from "@makeplane/propel/icons";
import { Breadcrumbs } from "@plane/blocks/breadcrumb";
import { EmptyStateCompact } from "@plane/blocks/empty-state";
import { Header } from "@plane/blocks/layout";
import { useTranslation } from "@plane/i18n";
import type { TClientReportState } from "@plane/types";
// components
import { NotAuthorizedView } from "@/components/auth-screens/not-authorized-view";
import { PortalListLoader } from "@/components/client-portal/portal/load-states";
import { BreadcrumbLink } from "@/components/common/breadcrumb-link";
import { LoadErrorRow } from "@/components/common/load-error-row";
import { AppHeader } from "@/components/core/app-header";
import { ContentWrapper } from "@/components/core/content-wrapper";
import { PageHead } from "@/components/core/page-title";
import { getReportUrl } from "@/components/reports/helper";
// hooks
import { useUserPermissions } from "@/hooks/store/user";
import { useAppRouter } from "@/hooks/use-app-router";
import { useClientReports } from "@/hooks/use-client-reports";
import { useClients } from "@/hooks/use-clients";
// local imports
import { MakeReportDialog } from "./make-dialog";
import { ClientReportTable } from "./report-table";

const STATES = ["all", "draft", "published"] as const;
type TStateTab = (typeof STATES)[number];

const STATE_LABELS: Record<TStateTab, string> = {
  all: "client_reports.state.all",
  draft: "client_reports.state.drafts",
  published: "client_reports.state.published",
};

const EVERYONE = "everyone";

/** Every report for a client someone can open, with the drafts a tab away. */
export const ClientReportsPage = observer(function ClientReportsPage(props: { workspaceSlug: string }) {
  const { workspaceSlug } = props;
  // states
  const [state, setState] = useState<TStateTab>("all");
  const [client, setClient] = useState<string>();
  const [pages, setPages] = useState(1);
  const [isMaking, setIsMaking] = useState(false);
  // hooks
  const { t } = useTranslation();
  const router = useAppRouter();
  const { workspaceUserInfo, allowPermissions } = useUserPermissions();
  const isAdmin = allowPermissions([EUserPermissions.ADMIN], EUserPermissionsLevel.WORKSPACE, workspaceSlug);
  const { data: clients } = useClients(workspaceSlug);
  const asked: TClientReportState | undefined = state === "all" ? undefined : state;
  const {
    data: list,
    error,
    mutate,
    isValidating,
    canView,
  } = useClientReports(workspaceSlug, { client, state: asked }, pages);
  // derived values
  const canMake = Boolean(list?.can_make.length);
  const isFiltered = Boolean(client || asked);
  const isFirstTime = !isFiltered && list?.total === 0;
  // An admin can make one for every client. A member who can't make any doesn't own a budget
  const ownsNothing = !isAdmin && Boolean(clients?.some((company) => !company.archived_at));

  if (workspaceUserInfo && !canView) return <NotAuthorizedView section="general" />;

  const makeButton = (
    <Button
      variant="primary"
      size="md"
      stretch="auto"
      icon={<Icon icon={AddOutline} />}
      label={t("client_reports.make.action")}
      onClick={() => setIsMaking(true)}
    />
  );

  const renderFirstTime = () => {
    if (canMake)
      return (
        <EmptyStateCompact
          assetKey="page"
          title={t("client_reports.list.empty")}
          description={t("client_reports.list.empty_about")}
          customButton={<div className="flex justify-center">{makeButton}</div>}
          rootClassName="py-16"
        />
      );
    return (
      <EmptyStateCompact
        assetKey="page"
        title={t("client_reports.list.empty")}
        description={t(ownsNothing ? "client_reports.list.not_yours" : "client_reports.list.no_clients")}
        actions={
          ownsNothing
            ? undefined
            : [
                {
                  label: t("answers.client.add"),
                  variant: "secondary",
                  onClick: () => router.push(`/${workspaceSlug}/clients/`),
                },
              ]
        }
        rootClassName="py-16"
      />
    );
  };

  const renderList = () => {
    if (!list)
      return error ? (
        <LoadErrorRow title={t("client_reports.list.failed")} onRetry={() => void mutate()} />
      ) : (
        <PortalListLoader />
      );
    if (list.total === 0)
      return isFirstTime ? (
        renderFirstTime()
      ) : (
        <p className="py-8 text-center text-body-sm-regular text-tertiary">{t("client_reports.list.empty_filter")}</p>
      );
    return (
      <ClientReportTable
        workspaceSlug={workspaceSlug}
        reports={list.results}
        total={list.total}
        isLoadingMore={isValidating}
        onLoadMore={() => setPages(pages + 1)}
      />
    );
  };

  return (
    <>
      <PageHead title={t("client_reports.title")} />
      <MakeReportDialog
        workspaceSlug={workspaceSlug}
        clients={list?.can_make ?? []}
        isOpen={isMaking}
        onClose={() => setIsMaking(false)}
      />
      <AppHeader
        header={
          <Header>
            <Header.LeftItem>
              <Breadcrumbs>
                <Breadcrumbs.Item
                  component={
                    <BreadcrumbLink
                      label={t("reports.title")}
                      href={getReportUrl(workspaceSlug)}
                      icon={<AnalyticsOutline className="size-4 text-tertiary" />}
                    />
                  }
                />
                <Breadcrumbs.Item component={<BreadcrumbLink label={t("client_reports.title")} isLast />} />
              </Breadcrumbs>
            </Header.LeftItem>
            <Header.RightItem>{canMake && !isFirstTime && makeButton}</Header.RightItem>
          </Header>
        }
      />
      <ContentWrapper>
        <div className="flex min-h-full flex-col gap-4 px-page-x py-6">
          {!isFirstTime && (
            <div className="flex flex-wrap items-center justify-between gap-3">
              <span>
                <Tabs
                  variant="contained"
                  stretch="auto"
                  value={state}
                  onValueChange={(value) => {
                    setState(value as TStateTab);
                    setPages(1);
                  }}
                >
                  <TabsList aria-label={t("client_reports.list.state")}>
                    {STATES.map((value) => (
                      <Tab key={value} value={value} label={t(STATE_LABELS[value])} />
                    ))}
                  </TabsList>
                </Tabs>
              </span>
              <SelectField
                size="md"
                width="fit"
                aria-label={t("client_reports.list.client")}
                options={[
                  { value: EVERYONE, label: t("client_reports.list.all_clients") },
                  ...(clients ?? []).map(({ id, name }) => ({ value: id, label: name })),
                ]}
                value={client ?? EVERYONE}
                onValueChange={(value) => {
                  setClient(value && value !== EVERYONE ? value : undefined);
                  setPages(1);
                }}
              />
            </div>
          )}
          {renderList()}
        </div>
      </ContentWrapper>
    </>
  );
});
