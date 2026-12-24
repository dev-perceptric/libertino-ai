/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useCallback, useState } from "react";
import { observer } from "mobx-react";
// plane imports
import { Button } from "@makeplane/propel/components/button";
import { Icon } from "@makeplane/propel/components/icon";
import { IconButton } from "@makeplane/propel/components/icon-button";
import { Tab, Tabs, TabsList } from "@makeplane/propel/components/tabs";
import { AddOutline, DollarOutline, DownloadOutline } from "@makeplane/propel/icons";
import { Breadcrumbs } from "@plane/blocks/breadcrumb";
import { EmptyStateCompact, EmptyStateDetailed } from "@plane/blocks/empty-state";
import { Header } from "@plane/blocks/layout";
import { useTranslation } from "@plane/i18n";
import type { TDealFilters, TDealLayout } from "@plane/types";
// components
import { NotAuthorizedView } from "@/components/auth-screens/not-authorized-view";
import { PortalListLoader, PortalLoadError } from "@/components/client-portal/portal/load-states";
import { BreadcrumbLink } from "@/components/common/breadcrumb-link";
import { AppHeader } from "@/components/core/app-header";
import { ContentWrapper } from "@/components/core/content-wrapper";
import { PageHead } from "@/components/core/page-title";
import { showTimeError } from "@/components/time-tracking/helper";
// hooks
import { useUserPermissions } from "@/hooks/store/user";
import { useCanSeeDeals, useDealBoard, useDeals, useDealStages } from "@/hooks/use-deals";
import { useElementWidth } from "@/hooks/use-element-width";
// local imports
import { DealBoard } from "./deal-board";
import { DealFilterBar } from "./deal-filters";
import { DealList } from "./deal-list";
import { DealViews } from "./deal-views";
import { exportDeals } from "./export-deals";
import { useDealNames } from "./helper";
import { newDealDialog } from "./opener";
import { useDealsAddress } from "./use-deals-address";
import { useMoveDeal } from "./use-move-deal";

const PAGE = 50;
/** Below this, a column of the board would be the whole screen. */
const NARROW = 640;

/** Every deal that's being talked about, as a board or as a list. */
export const DealsPage = observer(function DealsPage(props: { workspaceSlug: string }) {
  const { workspaceSlug } = props;
  // states
  const [count, setCount] = useState(PAGE);
  const [isExporting, setIsExporting] = useState(false);
  // store hooks
  const { workspaceUserInfo } = useUserPermissions();
  // hooks
  const canSee = useCanSeeDeals(workspaceSlug);
  const { show, ...shown } = useDealsAddress();
  const { layout, filters, sort } = shown;
  const { ref, width } = useElementWidth();
  const isNarrow = width !== undefined && width < NARROW;
  const isBoard = layout === "board" && !isNarrow;
  const { state: _state, stage: _stage, ...boardFilters } = filters;
  const { data: stageData, error: stagesError, mutate: reloadStages } = useDealStages(workspaceSlug);
  const board = useDealBoard(workspaceSlug, boardFilters, count, width !== undefined && isBoard);
  const list = useDeals(workspaceSlug, filters, sort, count, width !== undefined && !isBoard);
  const { move, announcement } = useMoveDeal(workspaceSlug);
  const names = useDealNames();
  const { t } = useTranslation();

  const changeFilters = useCallback((next: TDealFilters) => show({ filters: next }), [show]);

  if (workspaceUserInfo && !canSee) return <NotAuthorizedView section="general" />;
  // derived values
  const stages = stageData?.stages;
  const current = isBoard ? board : list;
  const error = stagesError ?? current.error;
  const isReady = Boolean(stages && current.data);
  const isFiltered = Object.keys(isBoard ? boardFilters : filters).length > 0;
  const total = isBoard ? board.data?.columns.reduce((sum, column) => sum + column.count, 0) : list.data?.total;
  const showMore = (): void => setCount(count + PAGE);

  const handleExport = async (): Promise<void> => {
    if (!stages) return;
    setIsExporting(true);
    try {
      await exportDeals({ workspaceSlug, filters: isBoard ? boardFilters : filters, sort, stages, names, t });
    } catch (exportError) {
      showTimeError(t("deals.export.failed"), exportError, t("client_portal.common.try_again"));
    }
    setIsExporting(false);
  };

  const renderEmpty = () =>
    isFiltered ? (
      <EmptyStateCompact
        assetKey="search"
        title={t("deals.empty.no_match")}
        actions={[{ label: t("deals.filters.clear"), variant: "secondary", onClick: () => changeFilters({}) }]}
        rootClassName="py-10"
      />
    ) : (
      <EmptyStateDetailed
        align="center"
        assetKey="deal"
        title={t("deals.empty.title")}
        description={t("deals.empty.description")}
        actions={[{ label: t("deals.new"), variant: "primary", onClick: () => newDealDialog.open({}) }]}
      />
    );

  const renderBody = () => {
    if (error && !isReady)
      return (
        <PortalLoadError
          onRetry={() => {
            void reloadStages();
            void current.mutate();
          }}
        />
      );
    if (!stages || !isReady) return <PortalListLoader />;
    if (!total) return renderEmpty();
    if (isBoard && board.data)
      return (
        <DealBoard
          workspaceSlug={workspaceSlug}
          board={board.data}
          stages={stages}
          onMove={(deal, stage) => void move(deal, stage)}
          onShowMore={showMore}
        />
      );
    return (
      list.data && (
        <DealList
          workspaceSlug={workspaceSlug}
          deals={list.data.results}
          total={list.data.total}
          stages={stages}
          sort={sort}
          isNarrow={isNarrow}
          isLoadingMore={list.isValidating && list.data.results.length < Math.min(count, list.data.total)}
          onSort={(next) => show({ sort: next })}
          onMove={(deal, stage) => void move(deal, stage)}
          onShowMore={showMore}
        />
      )
    );
  };

  const body = (
    <>
      <div className="flex flex-col gap-3 px-page-x pt-5 pb-3">
        <DealViews workspaceSlug={workspaceSlug} shown={shown} onShow={show} />
        <DealFilterBar workspaceSlug={workspaceSlug} filters={filters} isBoard={isBoard} onChange={changeFilters} />
      </div>
      {isBoard && isReady && total ? renderBody() : <div className="px-page-x pt-2 pb-6">{renderBody()}</div>}
    </>
  );

  return (
    <>
      <PageHead title={t("deals.title")} />
      <AppHeader
        header={
          <Header>
            <Header.LeftItem>
              <Breadcrumbs>
                <Breadcrumbs.Item
                  component={
                    <BreadcrumbLink
                      label={t("deals.title")}
                      icon={<DollarOutline className="size-4 text-tertiary" />}
                      isLast
                    />
                  }
                />
              </Breadcrumbs>
            </Header.LeftItem>
            <Header.RightItem>
              {!isNarrow && (
                <Tabs
                  variant="contained"
                  value={layout}
                  onValueChange={(value) => show({ layout: value as TDealLayout })}
                >
                  <TabsList aria-label={t("deals.layout.label")}>
                    <Tab value="board" label={t("deals.layout.board")} />
                    <Tab value="list" label={t("deals.layout.list")} />
                  </TabsList>
                </Tabs>
              )}
              <IconButton
                variant="secondary"
                size="md"
                aria-label={t("deals.export.action")}
                title={t("deals.export.action")}
                icon={<Icon icon={DownloadOutline} />}
                loading={isExporting}
                disabled={!total}
                onClick={() => void handleExport()}
              />
              {isNarrow ? (
                // The words don't fit next to the title in every language
                <IconButton
                  variant="primary"
                  size="md"
                  aria-label={t("deals.new")}
                  icon={<Icon icon={AddOutline} />}
                  onClick={() => newDealDialog.open({})}
                />
              ) : (
                <Button
                  variant="primary"
                  size="md"
                  stretch="auto"
                  label={t("deals.new")}
                  onClick={() => newDealDialog.open({})}
                />
              )}
            </Header.RightItem>
          </Header>
        }
      />
      <ContentWrapper className={isBoard ? "flex flex-col overflow-y-hidden" : undefined}>
        <h1 className="sr-only">{t("deals.title")}</h1>
        <p role="status" className="sr-only">
          {announcement}
        </p>
        <div ref={ref} className={isBoard ? "flex min-h-0 flex-1 flex-col" : undefined}>
          {body}
        </div>
      </ContentWrapper>
    </>
  );
});
