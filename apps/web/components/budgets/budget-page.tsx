/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useRef, useState } from "react";
import { observer } from "mobx-react";
import { useSearchParams } from "next/navigation";
// plane imports
import { Button } from "@makeplane/propel/components/button";
import { Icon } from "@makeplane/propel/components/icon";
import { IconButton } from "@makeplane/propel/components/icon-button";
import { Menu, MenuContent, MenuItem, MenuTrigger } from "@makeplane/propel/components/menu";
import { Tab, Tabs, TabsList, TabsPanel } from "@makeplane/propel/components/tabs";
import { DeleteOutline, EditOutline, MoreHorizontalOutline, PieOutline, TickOutline } from "@makeplane/propel/icons";
import { Breadcrumbs } from "@plane/blocks/breadcrumb";
import { ConfirmDialog } from "@plane/blocks/dialog";
import { EmptyStateCompact } from "@plane/blocks/empty-state";
import { Header } from "@plane/blocks/layout";
import { useTranslation } from "@plane/i18n";
// components
import { NotAuthorizedView } from "@/components/auth-screens/not-authorized-view";
import { PortalListLoader, PortalLoadError } from "@/components/client-portal/portal/load-states";
import { BreadcrumbLink } from "@/components/common/breadcrumb-link";
import { AppHeader } from "@/components/core/app-header";
import { ContentWrapper } from "@/components/core/content-wrapper";
import { PageHead } from "@/components/core/page-title";
import { BudgetInvoices } from "@/components/invoices/budget-invoices";
import { NewInvoiceWizard } from "@/components/invoices/new-invoice-wizard";
import { showTimeError } from "@/components/time-tracking/helper";
// hooks
import { useUserPermissions } from "@/hooks/store/user";
import { useAppRouter } from "@/hooks/use-app-router";
import { useBudget, useBudgets } from "@/hooks/use-budgets";
import { useInvoiceAccess } from "@/hooks/use-invoices";
// services
import { BudgetService } from "@/services/budget.service";
// local imports
import { AttentionBadge } from "./attention-badge";
import { BudgetFormDialog } from "./budget-form-dialog";
import { BudgetTime } from "./budget-time";
import { useDay } from "./helper";
import { LineQuestionDialog } from "./lines/line-question";
import { LinesTable } from "./lines/lines-table";
import { useBudgetChanges } from "./use-budget-changes";
import { WhatsLeft } from "./whats-left";

const budgetService = new BudgetService();

const TABS = ["left", "lines", "time", "invoices"] as const;
type TTab = (typeof TABS)[number];

/** One budget: what's left of it, what was agreed, and the time on it. */
export const BudgetPage = observer(function BudgetPage(props: { workspaceSlug: string; budgetId: string }) {
  const { workspaceSlug, budgetId } = props;
  // states
  // A link can open one of the others, such as "?tab=time"
  const asked = useSearchParams().get("tab");
  const [tab, setTab] = useState<TTab>(TABS.find((value) => value === asked) ?? "left");
  const [open, setOpen] = useState<"edit" | "finish" | "delete" | "invoice" | undefined>();
  const [isBusy, setIsBusy] = useState(false);
  // refs
  const tabsRef = useRef<HTMLDivElement>(null);
  // router
  const router = useAppRouter();
  // store hooks
  const { workspaceUserInfo } = useUserPermissions();
  // hooks
  const { data: budget, error, mutate, canView, reader, show } = useBudget(workspaceSlug, budgetId);
  const { data: list, mutate: reloadList } = useBudgets(workspaceSlug);
  const invoices = useInvoiceAccess(workspaceSlug);
  const changes = useBudgetChanges(workspaceSlug, budgetId, reader, show);
  const { t } = useTranslation();
  const formatDay = useDay();
  if (workspaceUserInfo && !canView) return <NotAuthorizedView section="general" />;
  // derived values
  const isActive = budget?.state === "active";
  // The server only tells it to people who see the money of this budget
  const canInvoice = invoices.canView && budget?.invoiced !== undefined;
  const tabs = TABS.filter((value) => value !== "invoices" || canInvoice);
  const days = [budget?.starts_on, budget?.ends_on].map((day) => (day ? formatDay(day) : "…"));
  const facts = budget && [
    budget.number,
    budget.client_name,
    budget.project_name ?? t("budgets.list.no_project"),
    (budget.starts_on || budget.ends_on) && days.join(" – "),
    budget.po_number && `${t("budgets.edit.po_number")}: ${budget.po_number}`,
    budget.owner_name,
  ];

  // The list has every budget this person can open
  const isMissing = error && list && !list.budgets.some(({ id }) => id === budgetId);

  /** A button on one tab opens another. It disappears with its tab, so the focus goes to the new one. */
  const goTo = (next: TTab) => {
    setTab(next);
    requestAnimationFrame(() =>
      tabsRef.current?.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]')?.focus()
    );
  };

  const setState = async (state: "active" | "finished") => {
    setIsBusy(true);
    const saved = await changes.run((params) => budgetService.updateBudget(workspaceSlug, budgetId, { state }, params));
    setIsBusy(false);
    if (saved) setOpen(undefined);
  };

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
                      label={t("budgets.finish.reopen")}
                      loading={isBusy}
                      onClick={() => void setState("active")}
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
                          <MenuItem
                            icon={<Icon icon={TickOutline} />}
                            label={t("budgets.finish.action")}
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
          {budget && facts ? (
            <>
              <div className="flex flex-col gap-1">
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                  <h1 className="min-w-0 text-h4-semibold break-words text-primary">{budget.name}</h1>
                  <AttentionBadge budget={budget} />
                </div>
                <p className="text-body-sm-regular text-tertiary">{facts.filter(Boolean).join(" · ")}</p>
                {budget.note && (
                  <p className="mt-1 max-w-prose text-body-sm-regular break-words whitespace-pre-wrap text-secondary">
                    {budget.note}
                  </p>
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
                    {tabs.map((value) => (
                      <Tab
                        key={value}
                        value={value}
                        label={t(value === "invoices" ? "invoices.budget.tab" : `budgets.tabs.${value}`)}
                      />
                    ))}
                  </TabsList>
                  <TabsPanel value="left">
                    <div className="pt-6">
                      <WhatsLeft budget={budget} onAddLines={() => goTo("lines")} onPlaceTime={() => goTo("time")} />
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
                  {canInvoice && (
                    <TabsPanel value="invoices">
                      <div className="pt-6">
                        <BudgetInvoices
                          workspaceSlug={workspaceSlug}
                          budgetId={budgetId}
                          onMake={() => setOpen("invoice")}
                        />
                      </div>
                    </TabsPanel>
                  )}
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
              {canInvoice && (
                <NewInvoiceWizard
                  workspaceSlug={workspaceSlug}
                  from={{ budget: budgetId }}
                  isOpen={open === "invoice"}
                  onClose={() => setOpen(undefined)}
                />
              )}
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
        isOpen={open === "finish"}
        variant="primary"
        title={t("budgets.finish.title")}
        content={t("budgets.finish.description")}
        primaryButtonText={{ loading: t("budgets.finish.confirm"), default: t("budgets.finish.confirm") }}
        secondaryButtonText={t("budgets.cancel")}
        isSubmitting={isBusy}
        handleClose={() => setOpen(undefined)}
        handleSubmit={() => setState("finished")}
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
