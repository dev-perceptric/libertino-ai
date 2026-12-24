/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useEffect, useMemo, useRef, useState } from "react";
import { observer } from "mobx-react";
import { useRouter, useSearchParams } from "next/navigation";
import { autoScrollForElements } from "@atlaskit/pragmatic-drag-and-drop-auto-scroll/element";
import { v4 as uuidv4 } from "uuid";
// plane imports
import { Button } from "@makeplane/propel/components/button";
import { IconButton } from "@makeplane/propel/components/icon-button";
import { Icon } from "@makeplane/propel/components/icon";
import { InputField } from "@makeplane/propel/components/input-field";
import { AddOutline, DashboardsOutline, EditOutline } from "@makeplane/propel/icons";
import { BreadcrumbNavigationSelect, Breadcrumbs } from "@plane/blocks/breadcrumb";
import { ConfirmDialog } from "@plane/blocks/dialog";
import { EmptyStateCompact } from "@plane/blocks/empty-state";
import { Header } from "@plane/blocks/layout";
import { setToast } from "@plane/blocks/toast";
import { useTranslation } from "@plane/i18n";
import type { TDashboard, TDashboardItem, TDashboardPayload, TReportPage } from "@plane/types";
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
import { useDashboards } from "@/hooks/use-dashboards";
import { useModules } from "@/hooks/use-modules";
import { useBackConfirmation } from "@/hooks/use-back-confirmation";
import useReloadConfirmations from "@/hooks/use-reload-confirmation";
// services
import { TeamDashboardService } from "@/services/team-dashboard.service";
// local imports
import type { TChartActions } from "./chart-card";
import { ChartCard } from "./chart-card";
import { ChartSettings } from "./chart-settings";
import { countChoices, getChoicesQuery, getSavedChoices, isSameChoices, readChoices, toDashboard } from "./choices";
import { DashboardBar } from "./dashboard-bar";
import { MAX_CHARTS, NEW_CHART, isReportChart, moveChart } from "./helper";
import { isMeasureOn } from "./measures";

const dashboardService = new TeamDashboardService();

const NEW = "new";

/** Without an id it's a dashboard that wasn't saved yet. */
type TDraft = TDashboardPayload & Partial<Pick<TDashboard, "id" | "ready_made">>;

type Props = { workspaceSlug: string; dashboardId?: string };

/** Charts about the whole workspace. It starts ready-made, and people can change it or make their own. */
export const DashboardsPage = observer(function DashboardsPage(props: Props) {
  const { workspaceSlug, dashboardId } = props;
  // refs
  const scrollRef = useRef<HTMLDivElement>(null);
  const gridRef = useRef<HTMLDivElement>(null);
  // states
  const [draft, setDraft] = useState<TDraft | undefined>();
  const [isChanged, setIsChanged] = useState(false);
  const [selectedId, setSelectedId] = useState<string | undefined>();
  const [nameError, setNameError] = useState<string | undefined>();
  const [isSaving, setIsSaving] = useState(false);
  const [confirming, setConfirming] = useState<"discard" | "delete" | undefined>();
  // hooks
  const router = useRouter();
  const params = useSearchParams();
  const { t } = useTranslation();
  const { workspaceUserInfo } = useUserPermissions();
  const { data: dashboards, error, mutate, canView } = useDashboards(workspaceSlug);
  const { isOn, isLoaded } = useModules(workspaceSlug);
  const { setShowAlert } = useReloadConfirmations(true, t("dashboards.discard.leave"));
  // derived values
  const saved = dashboards?.find(({ id }) => id === dashboardId) ?? dashboards?.[0];
  const dashboard = draft ?? saved;
  const selected = draft?.charts.find(({ id }) => id === selectedId);
  const isEditing = Boolean(draft);
  const isMoney = dashboard?.ready_made === "money";
  const getName = ({ name, ready_made: readyMade }: Pick<TDraft, "name" | "ready_made">) =>
    name || t(readyMade === "money" ? "dashboards.ready_made_money" : "dashboards.ready_made");
  // One that needs a part of the app that's off stays saved, and comes back with it
  const shownCharts =
    dashboard?.charts.filter((chart) => isReportChart(chart) || isMeasureOn(chart.measure, isOn)) ?? [];
  const baseUrl = `/${workspaceSlug}/dashboards/`;
  const pageUrl = dashboardId ? `${baseUrl}${dashboardId}/` : baseUrl;
  // While you look, what you pick is in the address. While you edit, it's part of the dashboard.
  const savedChoices = dashboard ? getSavedChoices(dashboard) : {};
  const looking = draft ? undefined : readChoices(params);
  const choices = looking ?? savedChoices;

  useBackConfirmation(isEditing && isChanged, t("dashboards.discard.leave"));
  useEffect(() => setShowAlert(isEditing && isChanged), [isEditing, isChanged, setShowAlert]);

  useEffect(() => {
    const element = scrollRef.current;
    if (!element || !isEditing) return;
    return autoScrollForElements({ element });
  }, [isEditing]);

  const startEditing = (next: TDraft) => {
    setDraft(next);
    setIsChanged(false);
    setSelectedId(undefined);
    setNameError(undefined);
    if (looking) router.replace(pageUrl);
  };

  const handleChoices = (next: TReportPage) => {
    if (draft) updateDraft(toDashboard(next));
    // What it was saved with needs no address of its own
    else router.replace(isSameChoices(next, savedChoices) ? pageUrl : `${pageUrl}?${getChoicesQuery(next)}`);
  };

  const handleReset = () => handleChoices(draft ? {} : savedChoices);
  const canReset = draft ? countChoices(choices) > 0 : !isSameChoices(choices, savedChoices);

  const stopEditing = () => {
    setDraft(undefined);
    setIsChanged(false);
    setSelectedId(undefined);
    setConfirming(undefined);
  };

  const actions = useMemo<TChartActions>(() => {
    const change = (getCharts: (charts: TDashboardItem[]) => TDashboardItem[]) => {
      setDraft((current) => current && { ...current, charts: getCharts(current.charts) });
      setIsChanged(true);
    };
    return {
      onSelect: (id) => setSelectedId((current) => (current === id ? undefined : id)),
      onMove: (id, targetId, side) => change((charts) => moveChart(charts, id, targetId, side)),
      onResize: (id, width) =>
        change((charts) => charts.map((chart) => (chart.id === id ? { ...chart, width } : chart))),
      onRemove: (id) => change((charts) => charts.filter((chart) => chart.id !== id)),
    };
  }, []);

  if (workspaceUserInfo && !canView) return <NotAuthorizedView section="general" />;

  const updateDraft = (change: Partial<TDraft>) => {
    setDraft((current) => current && { ...current, ...change });
    setIsChanged(true);
  };

  const handleAdd = () => {
    if (!draft) return;
    const chart: TDashboardItem = { ...NEW_CHART, id: uuidv4() };
    updateDraft({ charts: [...draft.charts, chart] });
    setSelectedId(chart.id);
    // Once it's on the page
    requestAnimationFrame(() => gridRef.current?.lastElementChild?.scrollIntoView({ block: "nearest" }));
  };

  const handleSave = async () => {
    if (!draft) return;
    const { id, charts, period, filters } = draft;
    const name = draft.name.trim();
    // Only the ready-made dashboard can go without a name
    if (!name && (!id || saved?.name)) {
      setSelectedId(undefined);
      setNameError(t("dashboards.settings.name_required"));
      return;
    }
    if (id && !isChanged) {
      stopEditing();
      return;
    }
    setIsSaving(true);
    try {
      const result = id
        ? await dashboardService.update(workspaceSlug, id, {
            charts,
            period,
            filters,
            ...(name ? { name } : {}),
          })
        : await dashboardService.create(workspaceSlug, { name, charts, period, filters });
      await mutate(
        (current = []) => (id ? current.map((item) => (item.id === id ? result : item)) : [...current, result]),
        { revalidate: false }
      );
      stopEditing();
      setToast({ type: "success", title: t("dashboards.saved") });
      if (!id) router.push(`${baseUrl}${result.id}/`);
    } catch (saveError) {
      showTimeError(t("dashboards.save_failed"), saveError, t("client_portal.common.try_again"));
    } finally {
      setIsSaving(false);
    }
  };

  const handleDelete = async () => {
    if (!draft?.id) return;
    setIsSaving(true);
    try {
      await dashboardService.remove(workspaceSlug, draft.id);
      stopEditing();
      await mutate();
      router.push(baseUrl);
    } catch (deleteError) {
      showTimeError(t("dashboards.delete.failed"), deleteError, t("client_portal.common.try_again"));
    } finally {
      setIsSaving(false);
    }
  };

  const getDeleteText = () => {
    if (isMoney) return "dashboards.delete.money";
    return dashboards?.length === 1 ? "dashboards.delete.last" : "dashboards.delete.description";
  };

  const renderActions = () => {
    if (!dashboard) return null;
    if (!draft)
      return (
        saved?.can_edit && (
          <Button
            variant="primary"
            size="md"
            stretch="auto"
            icon={<Icon icon={EditOutline} />}
            label={t("dashboards.edit")}
            onClick={() => {
              const { id, name, charts, period, filters, ready_made } = saved;
              startEditing({ id, name, charts, period, filters, ready_made });
            }}
          />
        )
      );
    return (
      <>
        <Button
          variant="secondary"
          size="md"
          stretch="auto"
          label={t("time.form.cancel")}
          onClick={() => (isChanged ? setConfirming("discard") : stopEditing())}
        />
        <span className="max-md:hidden">
          <Button
            variant="secondary"
            size="md"
            stretch="auto"
            icon={<Icon icon={AddOutline} />}
            label={t("dashboards.add_chart")}
            disabled={draft.charts.length >= MAX_CHARTS}
            onClick={handleAdd}
          />
        </span>
        <span className="md:hidden">
          <IconButton
            variant="secondary"
            size="md"
            aria-label={t("dashboards.add_chart")}
            icon={<Icon icon={AddOutline} />}
            disabled={draft.charts.length >= MAX_CHARTS}
            onClick={handleAdd}
          />
        </span>
        <Button
          variant="primary"
          size="md"
          stretch="auto"
          label={t("dashboards.done")}
          loading={isSaving}
          onClick={() => void handleSave()}
        />
      </>
    );
  };

  return (
    <>
      <PageHead title={dashboard ? `${getName(dashboard)} - ${t("dashboards.title")}` : t("dashboards.title")} />
      <AppHeader
        header={
          <Header>
            {/* Phones need the room for the buttons, and the name is in the panel below */}
            <Header.LeftItem className={isEditing ? "max-md:hidden" : undefined}>
              <Breadcrumbs>
                <Breadcrumbs.Item
                  component={
                    <BreadcrumbLink
                      label={t("dashboards.title")}
                      href={baseUrl}
                      icon={<DashboardsOutline className="size-4 text-tertiary" />}
                    />
                  }
                />
                {dashboard && (
                  <Breadcrumbs.Item
                    component={
                      isEditing ? (
                        <BreadcrumbLink label={getName(dashboard)} isLast />
                      ) : (
                        <BreadcrumbNavigationSelect
                          selectedItemKey={saved?.id ?? ""}
                          placeholder={t("dashboards.title")}
                          showSearch={false}
                          navigationItems={[
                            ...(dashboards ?? []).map(({ id, name, ready_made }) => ({
                              key: id,
                              label: getName({ name, ready_made }),
                              icon: <DashboardsOutline className="size-4 text-tertiary" />,
                              onClick: () => router.push(`${baseUrl}${id}/`),
                            })),
                            {
                              key: NEW,
                              label: t("dashboards.new"),
                              icon: <AddOutline className="size-4 text-tertiary" />,
                              onClick: () =>
                                startEditing({ name: t("dashboards.new"), charts: [], period: {}, filters: {} }),
                            },
                          ]}
                          isLast
                        />
                      )
                    }
                    isLast
                  />
                )}
              </Breadcrumbs>
            </Header.LeftItem>
            <Header.RightItem>{renderActions()}</Header.RightItem>
          </Header>
        }
      />
      <ContentWrapper>
        <div className="flex h-full flex-col overflow-hidden lg:flex-row">
          <div ref={scrollRef} className="@container min-h-0 min-w-0 flex-1 overflow-y-auto px-page-x py-6">
            {isLoaded && shownCharts.length > 0 && (
              <DashboardBar
                workspaceSlug={workspaceSlug}
                choices={choices}
                onChange={handleChoices}
                onReset={canReset ? handleReset : undefined}
              />
            )}
            {dashboard && isLoaded ? (
              shownCharts.length > 0 ? (
                <div ref={gridRef} className="grid grid-cols-2 gap-4 @2xl:grid-cols-4">
                  {shownCharts.map((chart, index) => (
                    <ChartCard
                      key={chart.id}
                      workspaceSlug={workspaceSlug}
                      chart={chart}
                      choices={choices}
                      previousId={shownCharts[index - 1]?.id}
                      isSelected={isEditing && chart.id === selectedId}
                      actions={isEditing ? actions : undefined}
                    />
                  ))}
                </div>
              ) : (
                <EmptyStateCompact
                  assetKey="dashboard"
                  title={t("dashboards.empty.title")}
                  description={t(isEditing ? "dashboards.empty.editing" : "dashboards.empty.description")}
                  actions={
                    isEditing ? [{ label: t("dashboards.add_chart"), variant: "primary", onClick: handleAdd }] : []
                  }
                  rootClassName="py-16"
                />
              )
            ) : error ? (
              <PortalLoadError onRetry={() => void mutate()} />
            ) : (
              <PortalListLoader />
            )}
          </div>
          {draft && (
            <aside
              aria-label={t("dashboards.settings.title")}
              className="max-h-1/2 shrink-0 overflow-y-auto border-t border-subtle px-page-x py-5 lg:max-h-none lg:w-82 lg:border-t-0 lg:border-l lg:px-5 lg:py-6"
            >
              {selected ? (
                <ChartSettings
                  key={selected.id}
                  workspaceSlug={workspaceSlug}
                  chart={selected}
                  onChange={(next) =>
                    updateDraft({ charts: draft.charts.map((chart) => (chart.id === next.id ? next : chart)) })
                  }
                  onClose={() => setSelectedId(undefined)}
                />
              ) : (
                <div className="flex flex-col gap-5">
                  <div className="flex flex-col gap-1.5">
                    <h2 className="text-body-sm-semibold text-primary">{t("dashboards.settings.change")}</h2>
                    <p className="text-body-xs-regular text-tertiary">{t("dashboards.settings.change_description")}</p>
                  </div>
                  <InputField
                    size="lg"
                    orientation="vertical"
                    name="dashboard_name"
                    autoComplete="off"
                    label={t("dashboards.settings.name")}
                    placeholder={getName({ name: "", ready_made: draft.ready_made })}
                    maxLength={100}
                    value={draft.name}
                    error={nameError}
                    onChange={(e) => {
                      updateDraft({ name: e.target.value });
                      setNameError(undefined);
                    }}
                  />
                  {draft.id && (
                    <span className="self-start">
                      <Button
                        variant="secondary"
                        size="md"
                        stretch="auto"
                        label={t("dashboards.delete.action")}
                        onClick={() => setConfirming("delete")}
                      />
                    </span>
                  )}
                </div>
              )}
            </aside>
          )}
        </div>
      </ContentWrapper>
      <ConfirmDialog
        isOpen={confirming === "discard"}
        title={t("dashboards.discard.title")}
        content={t("dashboards.discard.description")}
        primaryButtonText={{ loading: t("dashboards.discard.action"), default: t("dashboards.discard.action") }}
        secondaryButtonText={t("dashboards.discard.keep")}
        isSubmitting={false}
        handleClose={() => setConfirming(undefined)}
        handleSubmit={stopEditing}
      />
      <ConfirmDialog
        isOpen={confirming === "delete"}
        title={t("dashboards.delete.title", { name: draft ? getName(draft) : "" })}
        content={t(getDeleteText())}
        primaryButtonText={{ loading: t("time.remove.action"), default: t("time.remove.action") }}
        secondaryButtonText={t("time.form.cancel")}
        isSubmitting={isSaving}
        handleClose={() => setConfirming(undefined)}
        handleSubmit={handleDelete}
      />
    </>
  );
});
