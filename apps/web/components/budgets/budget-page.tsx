/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useCallback, useEffect, useRef, useState } from "react";
import { observer } from "mobx-react";
import { useSearchParams } from "next/navigation";
import Link from "next/link";
// plane imports
import { Button } from "@makeplane/propel/components/button";
import { Icon } from "@makeplane/propel/components/icon";
import { IconButton } from "@makeplane/propel/components/icon-button";
import { Menu, MenuContent, MenuItem, MenuTrigger } from "@makeplane/propel/components/menu";
import { Tab, Tabs, TabsList, TabsPanel } from "@makeplane/propel/components/tabs";
import {
  AddOutline,
  DeleteOutline,
  EditOutline,
  MoreHorizontalOutline,
  PauseOutline,
  PieOutline,
  PlayOutline,
  RefreshOutline,
  StopCircleOutline,
  TickOutline,
} from "@makeplane/propel/icons";
import { Breadcrumbs } from "@plane/blocks/breadcrumb";
import { ConfirmDialog } from "@plane/blocks/dialog";
import { EmptyStateCompact } from "@plane/blocks/empty-state";
import { Header } from "@plane/blocks/layout";
import { setToast } from "@plane/blocks/toast";
import { useTranslation } from "@plane/i18n";
import type { TBudgetPayload } from "@plane/types";
import { cn } from "@plane/utils";
// components
import { NotAuthorizedView } from "@/components/auth-screens/not-authorized-view";
import { PortalListLoader, PortalLoadError } from "@/components/client-portal/portal/load-states";
import { BreadcrumbLink } from "@/components/common/breadcrumb-link";
import { AppHeader } from "@/components/core/app-header";
import { ContentWrapper } from "@/components/core/content-wrapper";
import { PageHead } from "@/components/core/page-title";
<<<<<<< HEAD
import { BudgetInvoices } from "@/components/invoices/budget-invoices";
import { NewInvoiceWizard } from "@/components/invoices/new-invoice-wizard";
=======
import { ProfitTab } from "@/components/profit/profit-tab";
>>>>>>> fd4b607ebcfc0ecc5f634084fa5cb978b5c4792a
import { showTimeError } from "@/components/time-tracking/helper";
// hooks
import { useUserPermissions } from "@/hooks/store/user";
import { useAppRouter } from "@/hooks/use-app-router";
import { useBudget, useBudgets } from "@/hooks/use-budgets";
<<<<<<< HEAD
import { useCanSeeDeals } from "@/hooks/use-deals";
import { useInvoiceAccess } from "@/hooks/use-invoices";
=======
import { useMoneyAccess } from "@/hooks/use-money-access";
>>>>>>> fd4b607ebcfc0ecc5f634084fa5cb978b5c4792a
// services
import { BudgetService } from "@/services/budget.service";
// local imports
import { AttentionBadge } from "./attention-badge";
import { BudgetExpenses } from "./budget-expenses";
import { BudgetFormDialog } from "./budget-form-dialog";
import { BudgetHistory } from "./budget-history";
import { BudgetTime } from "./budget-time";
import { ClientSees } from "./client-sees";
import { FinishDialog } from "./finish-dialog";
import { useDay } from "./helper";
import { usePeriodName } from "./retainer/helper";
import { MonthDialog } from "./retainer/month-dialogs";
import { MonthSwitch } from "./retainer/month-switch";
import { RetainerBadges } from "./retainer/retainer-badge";
import { isMonthOver } from "./retainer/terms";
import { LineQuestionDialog } from "./lines/line-question";
import { LinesTable } from "./lines/lines-table";
import { useBudgetChanges } from "./use-budget-changes";
import { WhatsLeft } from "./whats-left";

const budgetService = new BudgetService();

/** The server said why. Without a connection there's nothing to read. */
const isMessage = (error: unknown) => typeof (error as { error?: unknown } | undefined)?.error === "string";

<<<<<<< HEAD
const TABS = ["left", "lines", "time", "invoices", "history"] as const;
const OTHER_TAB_LABELS: Partial<Record<string, string>> = {
  invoices: "invoices.budget.tab",
  history: "budget_history.tab",
};
=======
const TABS = ["left", "lines", "time", "expenses", "profit", "history"] as const;
>>>>>>> fd4b607ebcfc0ecc5f634084fa5cb978b5c4792a
type TTab = (typeof TABS)[number];
/** Tabs with texts of their own. The others are in `budgets.tabs`. */
const TAB_LABELS: Partial<Record<TTab, string>> = {
  expenses: "expenses.title",
  profit: "profit.tab",
  history: "budget_history.tab",
};

/** One budget: what's left of it, what was agreed, and the time on it. */
export const BudgetPage = observer(function BudgetPage(props: { workspaceSlug: string; budgetId: string }) {
  const { workspaceSlug, budgetId } = props;
  // states
<<<<<<< HEAD
  // A link can open one of the others, such as "?tab=time"
  const asked = useSearchParams().get("tab");
  const [tab, setTab] = useState<TTab>(TABS.find((value) => value === asked) ?? "left");
  const [open, setOpen] = useState<"edit" | "finish" | "delete" | "pause" | "stop" | "invoice" | undefined>();
=======
  const [open, setOpen] = useState<"edit" | "finish" | "reopen" | "delete" | "pause" | "stop" | undefined>();
  // Every month of a retainer together, on the tab with the profit
  const [showsAllMonths, setShowsAllMonths] = useState(false);
>>>>>>> fd4b607ebcfc0ecc5f634084fa5cb978b5c4792a
  const [isBusy, setIsBusy] = useState(false);
  // refs
  const tabsRef = useRef<HTMLDivElement>(null);
  const shouldFocusTab = useRef(false);
  // router
  const router = useAppRouter();
  const params = useSearchParams();
  const periodId = params.get("period") ?? undefined;
  const wantedTab = TABS.find((value) => value === params.get("tab")) ?? "left";
  // store hooks
  const { workspaceUserInfo } = useUserPermissions();
  // hooks
  const {
    data: budget,
    error,
    isLoading,
    mutate,
    canView,
    reader,
    show,
  } = useBudget(workspaceSlug, budgetId, periodId);
  const { data: list, mutate: reloadList } = useBudgets(workspaceSlug);
<<<<<<< HEAD
  const invoices = useInvoiceAccess(workspaceSlug);
=======
  const { seesAll } = useMoneyAccess(workspaceSlug);
>>>>>>> fd4b607ebcfc0ecc5f634084fa5cb978b5c4792a
  const changes = useBudgetChanges(workspaceSlug, budgetId, reader, show, budget);
  const { t } = useTranslation();
  const formatDay = useDay();
  const getPeriodName = usePeriodName();

  // Someone who doesn't see what people cost can still get a link to it
  const tab = wantedTab === "profit" && !seesAll ? "left" : wantedTab;

  const showAddress = useCallback(
    (nextTab: TTab, nextPeriod?: string) => {
      const query = new URLSearchParams({
        ...(nextPeriod && { period: nextPeriod }),
        ...(nextTab !== "left" && { tab: nextTab }),
      });
      router.replace(`/${workspaceSlug}/budgets/${budgetId}/${query.size ? `?${query.toString()}` : ""}`);
    },
    [router, workspaceSlug, budgetId]
  );
  const setTab = (next: TTab) => showAddress(next, periodId);
  /** Shows a month of a retainer. Without one it's the month with today in it. */
  const showMonth = (id?: string) => showAddress(tab, id);

  // A month can go, for example when the first day changes. The one from the address is over then
  const isGone = Boolean(periodId && isMessage(error));
  useEffect(() => {
    if (!isGone) return;
    setToast({ type: "info", title: t("retainers.switch.gone") });
    showMonth();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, when the month turns out to be gone
  }, [isGone]);

<<<<<<< HEAD
  const canSeeDeals = useCanSeeDeals(workspaceSlug);
  const deal = canSeeDeals ? budget?.deal : undefined;
  // Until a deal is won, its budget only shows there
  const dealPath = deal && `/${workspaceSlug}/deals/${deal.id}/`;
  const replacedBy = budget?.state === "proposed" ? dealPath : undefined;
  useEffect(() => {
    if (replacedBy) router.replace(replacedBy);
  }, [replacedBy, router]);
=======
  useEffect(() => {
    if (!shouldFocusTab.current) return;
    shouldFocusTab.current = false;
    tabsRef.current?.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]')?.focus();
  }, [tab]);

>>>>>>> fd4b607ebcfc0ecc5f634084fa5cb978b5c4792a
  if (workspaceUserInfo && !canView) return <NotAuthorizedView section="general" />;
  // derived values
  const isActive = budget?.state === "active";
  const isRetainer = budget?.kind === "retainer";
  const { every, period } = budget ?? {};
<<<<<<< HEAD
  // The history and the invoices have every month in them
  const hasMonth = Boolean(every && period) && tab !== "history" && tab !== "invoices";
=======
  // The history has every month in it
  const hasMonth = Boolean(every && period) && tab !== "history" && !(tab === "profit" && showsAllMonths);
>>>>>>> fd4b607ebcfc0ecc5f634084fa5cb978b5c4792a
  const isPaused = Boolean(budget?.paused_from && !(budget.paused_until && budget.paused_until < reader.today));
  // The server only tells it to people who see the money of this budget
  const canInvoice = invoices.canView && budget?.invoiced !== undefined;
  const tabs = TABS.filter((value) => value !== "invoices" || canInvoice);
  const days = [budget?.starts_on, budget?.ends_on].map((day) => (day ? formatDay(day) : "…"));
  const hasStarted = Boolean(budget?.starts_on && budget.starts_on <= reader.today);
  const facts = budget && [
    budget.number,
    budget.client_name,
    budget.project_name ?? t("budgets.list.no_project"),
    every && hasStarted && budget.starts_on && t("retainers.since", { every, date: formatDay(budget.starts_on) }),
    every && !hasStarted && t(`retainers.every.${every}`),
    !isRetainer && (budget.starts_on || budget.ends_on) && days.join(" – "),
    budget.po_number && `${t("budgets.edit.po_number")}: ${budget.po_number}`,
    budget.owner_name,
  ];

  // The list has every budget this person can open
  const isMissing = error && list && !list.budgets.some(({ id }) => id === budgetId);

  /** A button on one tab opens another. It disappears with its tab, so the focus goes to the new one. */
  const goTo = (next: TTab) => {
    shouldFocusTab.current = true;
    setTab(next);
  };

  const handleReopen = async () => {
    setIsBusy(true);
    const saved = await changes.run((asked) =>
      budgetService.updateBudget(workspaceSlug, budgetId, { state: "active" }, asked)
    );
    setIsBusy(false);
    if (saved) setOpen(undefined);
  };

  const handleOpenNext = async () => {
    const saved = await changes.run((asked) => budgetService.openNextPeriod(workspaceSlug, budgetId, asked));
    const opened = saved?.periods[saved.periods.length - 1];
    if (!opened || !every) return;
    setToast({ type: "success", title: t("retainers.opened", { period: getPeriodName(opened, every) }) });
    showMonth(opened.id);
  };

  const setDates = (data: Pick<TBudgetPayload, "paused_from" | "ends_on">) =>
    changes.run((asked) => budgetService.updateBudget(workspaceSlug, budgetId, data, asked));

  const handleDelete = async () => {
    setIsBusy(true);
    try {
      await budgetService.deleteBudget(workspaceSlug, budgetId);
      router.push(`/${workspaceSlug}/budgets/`);
      void reloadList();
    } catch (deleteError) {
      showTimeError(t("budgets.remove.failed"), deleteError, t("client_portal.common.try_again"));
      setIsBusy(false);
    }
  };

  return (
    <>
      <PageHead title={budget ? `${budget.name} - ${t("budgets.title")}` : t("budgets.title")} />
      <AppHeader
        header={
          <Header>
            <Header.LeftItem>
              <Breadcrumbs>
                <Breadcrumbs.Item
                  component={
                    <BreadcrumbLink
                      label={t("budgets.title")}
                      href={`/${workspaceSlug}/budgets/`}
                      icon={<PieOutline className="size-4 text-tertiary" />}
                    />
                  }
                />
                {budget && <Breadcrumbs.Item component={<BreadcrumbLink label={budget.name} isLast />} />}
              </Breadcrumbs>
            </Header.LeftItem>
            <Header.RightItem>
              {canInvoice && (
                // On a phone it's on the tab with the invoices
                <span className="max-sm:hidden">
                  <Button
                    variant="secondary"
                    size="md"
                    stretch="auto"
                    label={t("invoices.budget.make")}
                    onClick={() => setOpen("invoice")}
                  />
                </span>
              )}
              {budget?.can_edit && (
                <>
                  {isActive ? (
                    // On a phone it's in the menu
                    <span className="max-sm:hidden">
                      <Button
                        variant="secondary"
                        size="md"
                        stretch="auto"
                        icon={<Icon icon={EditOutline} />}
                        label={t("budgets.edit.action")}
                        onClick={() => setOpen("edit")}
                      />
                    </span>
                  ) : (
                    <Button
                      variant="secondary"
                      size="md"
                      stretch="auto"
                      label={t("budget_actions.reopen")}
                      onClick={() => setOpen("reopen")}
                    />
                  )}
                  <Menu>
                    <MenuTrigger
                      render={
                        <IconButton
                          variant="ghost"
                          size="md"
                          aria-label={t("aria_labels.common.more_actions")}
                          icon={<Icon icon={MoreHorizontalOutline} />}
                        />
                      }
                    />
                    <MenuContent side="bottom" align="end">
                      {isActive && (
                        <>
                          <div className="sm:hidden">
                            <MenuItem
                              icon={<Icon icon={EditOutline} />}
                              label={t("budgets.edit.action")}
                              onClick={() => setOpen("edit")}
                            />
                          </div>
                          {isRetainer && budget.can_open_next && (
                            <MenuItem
                              icon={<Icon icon={AddOutline} />}
                              label={t("retainers.open_next", { every: budget.every })}
                              onClick={() => void handleOpenNext()}
                            />
                          )}
                          {isRetainer && budget.starts_on && (
                            <>
                              {isPaused ? (
                                <MenuItem
                                  icon={<Icon icon={PlayOutline} />}
                                  label={t(
                                    (budget.paused_from ?? "") > reader.today
                                      ? "retainers.pause.undo"
                                      : "retainers.pause.resume"
                                  )}
                                  onClick={() => void setDates({ paused_from: null })}
                                />
                              ) : (
                                <MenuItem
                                  icon={<Icon icon={PauseOutline} />}
                                  label={t("retainers.pause.action")}
                                  onClick={() => setOpen("pause")}
                                />
                              )}
                              {budget.ends_on ? (
                                <MenuItem
                                  icon={<Icon icon={RefreshOutline} />}
                                  label={t("retainers.stop.keep_going")}
                                  onClick={() => void setDates({ ends_on: null })}
                                />
                              ) : (
                                <MenuItem
                                  icon={<Icon icon={StopCircleOutline} />}
                                  label={t("retainers.stop.action")}
                                  onClick={() => setOpen("stop")}
                                />
                              )}
                            </>
                          )}
                          <MenuItem
                            icon={<Icon icon={TickOutline} />}
                            label={t("budget_actions.finish")}
                            onClick={() => setOpen("finish")}
                          />
                        </>
                      )}
                      <MenuItem
                        variant="danger"
                        icon={<Icon icon={DeleteOutline} />}
                        label={t("budgets.remove.action")}
                        onClick={() => setOpen("delete")}
                      />
                    </MenuContent>
                  </Menu>
                </>
              )}
            </Header.RightItem>
          </Header>
        }
      />
      <ContentWrapper>
        <div className="flex flex-col gap-6 px-page-x py-6">
          {budget && facts && !replacedBy ? (
            <>
              <div className="flex flex-col gap-1">
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                  <h1 className="min-w-0 text-h4-semibold break-words text-primary">{budget.name}</h1>
                  {!isMonthOver(budget, reader.today) && <AttentionBadge budget={budget} />}
                  <RetainerBadges budget={budget} today={reader.today} />
                </div>
                <p className="text-body-sm-regular text-tertiary">{facts.filter(Boolean).join(" · ")}</p>
<<<<<<< HEAD
                {deal && dealPath && (
                  <Link href={dealPath} className="self-start text-body-sm-regular text-secondary hover:underline">
                    {t("budgets.from_deal", { deal: deal.name })}
                  </Link>
=======
                {budget.finished_on && !isActive && (
                  <p className="text-body-sm-medium text-primary">
                    {t("budget_actions.finished_on", { date: formatDay(budget.finished_on) })}
                  </p>
                )}
                {budget.nothing_more_on && (
                  <p className="max-w-prose text-body-sm-regular break-words whitespace-pre-wrap text-secondary">
                    {[t("budget_actions.nothing_more"), budget.nothing_more_note].filter(Boolean).join(": ")}
                  </p>
>>>>>>> fd4b607ebcfc0ecc5f634084fa5cb978b5c4792a
                )}
                {budget.note && (
                  <p className="mt-1 max-w-prose text-body-sm-regular break-words whitespace-pre-wrap text-secondary">
                    {budget.note}
                  </p>
                )}
                {budget.can_edit && (
                  <ClientSees workspaceSlug={workspaceSlug} budget={budget} reader={reader} onSaved={show} />
                )}
              </div>
              <div ref={tabsRef}>
                <Tabs
                  variant="contained"
                  stretch="auto"
                  value={tabs.includes(tab) ? tab : "left"}
                  onValueChange={(value) => setTab(value as TTab)}
                >
                  <TabsList aria-label={t("budgets.tabs.label")}>
<<<<<<< HEAD
                    {tabs.map((value) => (
                      <Tab key={value} value={value} label={t(OTHER_TAB_LABELS[value] ?? `budgets.tabs.${value}`)} />
=======
                    {TABS.filter((value) => value !== "profit" || seesAll).map((value) => (
                      <Tab key={value} value={value} label={t(TAB_LABELS[value] ?? `budgets.tabs.${value}`)} />
>>>>>>> fd4b607ebcfc0ecc5f634084fa5cb978b5c4792a
                    ))}
                  </TabsList>
                  {hasMonth && every && period && (
                    <div className="pt-6">
                      <MonthSwitch period={period} every={every} periods={budget.periods} onShow={showMonth} />
                    </div>
                  )}
                  <div
                    aria-busy={isLoading}
                    className={cn(
                      hasMonth && "-mt-2",
                      "w-full transition-opacity motion-reduce:transition-none",
                      isLoading && "opacity-60"
                    )}
                  >
                    <TabsPanel value="left">
                      <div className="pt-6">
                        <WhatsLeft
                          budget={budget}
                          today={reader.today}
                          onShow={showMonth}
                          onEdit={() => setOpen("edit")}
                          onAddLines={() => goTo("lines")}
                          onPlaceTime={() => goTo("time")}
                          onPlaceExpenses={() => goTo("expenses")}
                        />
                      </div>
                    </TabsPanel>
                    <TabsPanel value="lines">
                      <div className="pt-6">
                        <LinesTable workspaceSlug={workspaceSlug} budget={budget} changes={changes} />
                      </div>
                    </TabsPanel>
                    <TabsPanel value="time">
                      <div className="pt-6">
                        <BudgetTime workspaceSlug={workspaceSlug} budget={budget} changes={changes} />
                      </div>
                    </TabsPanel>
<<<<<<< HEAD
                    {canInvoice && (
                      <TabsPanel value="invoices">
                        <div className="pt-6">
                          <BudgetInvoices
                            workspaceSlug={workspaceSlug}
                            budgetId={budgetId}
                            onMake={() => setOpen("invoice")}
=======
                    <TabsPanel value="expenses">
                      <div className="pt-6">
                        <BudgetExpenses key={budget.id} workspaceSlug={workspaceSlug} budget={budget} />
                      </div>
                    </TabsPanel>
                    {seesAll && (
                      <TabsPanel value="profit">
                        <div className="pt-6">
                          <ProfitTab
                            key={budget.id}
                            workspaceSlug={workspaceSlug}
                            budget={budget}
                            isAll={showsAllMonths}
                            onShowAll={setShowsAllMonths}
>>>>>>> fd4b607ebcfc0ecc5f634084fa5cb978b5c4792a
                          />
                        </div>
                      </TabsPanel>
                    )}
                    <TabsPanel value="history">
                      <div className="pt-6">
                        <BudgetHistory workspaceSlug={workspaceSlug} budget={budget} />
                      </div>
                    </TabsPanel>
                  </div>
                </Tabs>
              </div>
              <BudgetFormDialog
                isOpen={open === "edit"}
                workspaceSlug={workspaceSlug}
                budget={budget}
                reader={reader}
                onSaved={show}
                onClose={() => setOpen(undefined)}
              />
              <MonthDialog
                open={open === "pause" || open === "stop" ? open : undefined}
                workspaceSlug={workspaceSlug}
                budget={budget}
                reader={reader}
                onSaved={show}
                onClose={() => setOpen(undefined)}
              />
<<<<<<< HEAD
              {canInvoice && (
                <NewInvoiceWizard
                  workspaceSlug={workspaceSlug}
                  from={{ budget: budgetId }}
                  isOpen={open === "invoice"}
                  onClose={() => setOpen(undefined)}
                />
              )}
=======
              <FinishDialog
                isOpen={open === "finish"}
                workspaceSlug={workspaceSlug}
                budget={budget}
                reader={reader}
                onSaved={show}
                onClose={() => setOpen(undefined)}
              />
>>>>>>> fd4b607ebcfc0ecc5f634084fa5cb978b5c4792a
              <LineQuestionDialog question={changes.question} currency={budget.currency} />
            </>
          ) : isMissing ? (
            <EmptyStateCompact
              assetKey="estimate"
              title={t("budgets.missing.title")}
              description={t("budgets.missing.description")}
              actions={[
                {
                  label: t("budgets.missing.action"),
                  variant: "secondary",
                  onClick: () => router.push(`/${workspaceSlug}/budgets/`),
                },
              ]}
              rootClassName="py-10"
            />
          ) : error ? (
            <PortalLoadError onRetry={() => void mutate()} />
          ) : (
            <PortalListLoader />
          )}
        </div>
      </ContentWrapper>
      <ConfirmDialog
        isOpen={open === "reopen"}
        variant="primary"
        title={t("budget_actions.reopen_title", { name: budget?.name ?? "" })}
        content={t("budget_actions.reopen_about")}
        primaryButtonText={{ loading: t("budget_actions.reopen"), default: t("budget_actions.reopen") }}
        secondaryButtonText={t("budgets.cancel")}
        isSubmitting={isBusy}
        handleClose={() => setOpen(undefined)}
        handleSubmit={handleReopen}
      />
      <ConfirmDialog
        isOpen={open === "delete"}
        title={t("budgets.remove.title")}
        content={t("budgets.remove.description")}
        primaryButtonText={{ loading: t("budgets.remove.confirm"), default: t("budgets.remove.confirm") }}
        secondaryButtonText={t("budgets.cancel")}
        isSubmitting={isBusy}
        handleClose={() => setOpen(undefined)}
        handleSubmit={handleDelete}
      />
    </>
  );
});
