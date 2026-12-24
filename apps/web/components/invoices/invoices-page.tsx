/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useEffect, useState } from "react";
import { observer } from "mobx-react";
import Link from "next/link";
// plane imports
import { Banner } from "@makeplane/propel/components/banner";
import { Button } from "@makeplane/propel/components/button";
import { Icon } from "@makeplane/propel/components/icon";
import { IconButton } from "@makeplane/propel/components/icon-button";
import { InputField } from "@makeplane/propel/components/input-field";
import { Menu, MenuContent, MenuItem, MenuTrigger } from "@makeplane/propel/components/menu";
import { SelectField } from "@makeplane/propel/components/select-field";
import { Tab, Tabs, TabsList, TabsPanel } from "@makeplane/propel/components/tabs";
import { MoreHorizontalOutline, ReceiptOutline } from "@makeplane/propel/icons";
import { Breadcrumbs } from "@plane/blocks/breadcrumb";
import { EmptyStateDetailed } from "@plane/blocks/empty-state";
import { Header } from "@plane/blocks/layout";
import { useTranslation } from "@plane/i18n";
// components
import { SetupWizard } from "@/components/billing-settings/setup-wizard";
import { PortalListLoader, PortalLoadError } from "@/components/client-portal/portal/load-states";
import { BreadcrumbLink } from "@/components/common/breadcrumb-link";
import { AppHeader } from "@/components/core/app-header";
import { ContentWrapper } from "@/components/core/content-wrapper";
import { PageHead } from "@/components/core/page-title";
import { BankWizard } from "@/components/payments/bank/bank-wizard";
import { WaitingList } from "@/components/reminders/waiting-list";
import { ExportDialog } from "@/components/who-owes/export-dialog";
import { OwnDays, PeriodSelect } from "@/components/who-owes/period-filter";
import { PERIODS } from "@/components/who-owes/periods";
import type { GROUPS } from "@/components/who-owes/totals";
import { Totals } from "@/components/who-owes/totals";
// hooks
import { useWorkspace } from "@/hooks/store/use-workspace";
import { useUserPermissions } from "@/hooks/store/user";
import { useBillingSettings } from "@/hooks/use-billing";
import { useClients } from "@/hooks/use-clients";
import useDebounce from "@/hooks/use-debounce";
import { useInvoiceAccess, useInvoices } from "@/hooks/use-invoices";
import { useInvoiceTotals } from "@/hooks/use-who-owes";
// local imports
import { InvoiceTable } from "./invoice-table";
import { NewInvoiceWizard } from "./new-invoice-wizard";
import { ReadyTab } from "./ready-tab";
import { LIST_TABS, useListFilters } from "./use-list-filters";

const ALL = "all";
const SEARCH_DELAY_MS = 300;

type TListProps = { workspaceSlug: string; filters: ReturnType<typeof useListFilters>; onNew: () => void };

function InvoiceFilters({ workspaceSlug, filters }: Pick<TListProps, "workspaceSlug" | "filters">) {
  const { period, shared, isFiltered, change, clear } = filters;
  // states
  const [search, setSearch] = useState(shared.search);
  const debounced = useDebounce(search.trim(), SEARCH_DELAY_MS);
  // hooks
  const { data: clients } = useClients(workspaceSlug);
  const { t } = useTranslation();

  useEffect(() => {
    if (debounced !== shared.search) change({ search: debounced });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only what someone typed goes to the address
  }, [debounced]);

  // The button under an empty list clears them too
  useEffect(() => {
    if (!isFiltered) setSearch("");
  }, [isFiltered]);

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <span className="w-full sm:w-72">
          <InputField
            orientation="vertical"
            size="md"
            type="search"
            name="search"
            autoComplete="off"
            aria-label={t("invoices.list.search")}
            placeholder={t("invoices.list.search")}
            maxLength={100}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </span>
        {clients && clients.length > 1 && (
          <SelectField
            width="fit"
            size="md"
            aria-label={t("invoices.list.client")}
            options={[
              { value: ALL, label: t("invoices.list.all_clients") },
              ...clients.map(({ id, name }) => ({ value: id, label: name })),
            ]}
            value={shared.client || ALL}
            onValueChange={(value) => change({ client: !value || value === ALL ? "" : value })}
          />
        )}
        <PeriodSelect
          periods={PERIODS}
          value={period}
          onChange={(value) => change({ period: value === ALL ? "" : value, from: "", to: "" })}
        />
        {isFiltered && <Button variant="ghost" size="md" stretch="auto" label={t("who_owes.clear")} onClick={clear} />}
      </div>
      {period === "own" && (
        <div className="max-w-md">
          <OwnDays days={shared} onChange={({ from = "", to = "" }) => change({ from, to })} />
        </div>
      )}
    </div>
  );
}

function InvoiceList({ workspaceSlug, filters, onNew }: TListProps) {
  const { tab, hasPeriod, isFiltered, clear } = filters;
  // hooks
  const { list, error, isLoadingMore, loadMore, reload } = useInvoices(workspaceSlug, filters.filters);
  const { t } = useTranslation();

  if (!list) return error ? <PortalLoadError onRetry={reload} /> : <PortalListLoader />;
  if (!list.total && !isFiltered && tab === "all")
    return (
      <EmptyStateDetailed
        align="center"
        assetKey="estimate"
        title={t("who_owes.empty_title")}
        description={t("who_owes.empty_description")}
        actions={[{ label: t("invoices.new"), variant: "primary", onClick: onNew }]}
      />
    );
  if (!list.results.length)
    return (
      <div className="flex flex-col items-start gap-3">
        <p className="text-body-sm-regular text-tertiary">
          {t(hasPeriod ? "who_owes.nothing" : isFiltered ? "who_owes.nothing_filtered" : `who_owes.none.${tab}`)}
        </p>
        {isFiltered && (
          <Button variant="secondary" size="md" stretch="auto" label={t("who_owes.clear")} onClick={clear} />
        )}
      </div>
    );
  return (
    <InvoiceTable
      workspaceSlug={workspaceSlug}
      invoices={list.results}
      total={list.total}
      isLoadingMore={isLoadingMore}
      onLoadMore={loadMore}
    />
  );
}

/** Every invoice, and what's ready to become one. The first time, an admin answers a few questions first. */
export const InvoicesPage = observer(function InvoicesPage(props: { workspaceSlug: string }) {
  const { workspaceSlug } = props;
  // states
  const [openWizard, setOpenWizard] = useState<"new" | "setup" | "bank" | "export" | undefined>();
  // store hooks
  const { currentWorkspace } = useWorkspace();
  const { workspaceUserInfo } = useUserPermissions();
  // hooks
  const { isAdmin, seesAll, canView } = useInvoiceAccess(workspaceSlug);
  const filters = useListFilters(workspaceSlug);
  // Ready to invoice has no filters, so its totals are of everything
  const shared = filters.tab === "ready" ? {} : filters.shared;
  const { data: totals } = useInvoiceTotals(workspaceSlug, shared);
  const { data: settings, error, mutate } = useBillingSettings(workspaceSlug);
  const { t } = useTranslation();
  // derived values
  const { tab, age, change } = filters;
  const canStart = Boolean(settings?.is_set_up);

  const getTabLabel = (group: (typeof GROUPS)[number]): string => {
    const count = totals?.currencies.reduce((sum, currency) => sum + currency[group].count, 0);
    return count ? `${t(`who_owes.${group}`)} (${count})` : t(`who_owes.${group}`);
  };

  const renderSetup = () => (
    <EmptyStateDetailed
      align="center"
      assetKey="estimate"
      title={t(isAdmin ? "invoices.set_up" : "invoices.list.empty_title")}
      description={t(isAdmin ? "invoices.set_up_description" : "invoices.needs_setup")}
      actions={
        isAdmin
          ? [{ label: t("invoices.set_up"), variant: "primary", onClick: () => setOpenWizard("setup") }]
          : undefined
      }
    />
  );

  const renderContent = () => {
    if (!workspaceUserInfo) return <PortalListLoader />;
    if (!canView)
      return (
        <EmptyStateDetailed
          align="center"
          assetKey="no-access"
          title={t("invoices.title")}
          description={t("invoices.ask_admin")}
        />
      );
    if (!settings) return error ? <PortalLoadError onRetry={() => void mutate()} /> : <PortalListLoader />;
    if (!canStart) return renderSetup();
    return (
      <>
        {isAdmin && settings.missing.length > 0 && (
          <Banner
            placement="inline"
            variant="warning"
            title={t("billing_settings.missing_title")}
            description={settings.missing.map((key) => t(`billing_settings.missing.${key}`)).join(" ")}
            actions={
              <Button
                variant="secondary"
                size="sm"
                stretch="auto"
                nativeButton={false}
                label={t("invoices.finish_setup")}
                render={<Link href={`/${workspaceSlug}/settings/billing/`} />}
              />
            }
          />
        )}
        <WaitingList workspaceSlug={workspaceSlug} />
        {tab !== "ready" && <InvoiceFilters workspaceSlug={workspaceSlug} filters={filters} />}
        <Totals
          workspaceSlug={workspaceSlug}
          filters={shared}
          ages={{
            picked: age,
            onPick: (value) =>
              change(value === age ? { age: "" } : { age: value, tab: value === "not_due" ? "open" : "overdue" }),
          }}
        />
        <Tabs
          variant="contained"
          stretch="auto"
          value={tab}
          // How late it is only says something about the tab it was picked in
          onValueChange={(value) => change({ tab: value === "all" ? "" : String(value), age: "" })}
        >
          <TabsList aria-label={t("invoices.tabs.label")}>
            {LIST_TABS.map((value) => (
              <Tab key={value} value={value} label={value === "all" ? t("who_owes.all") : getTabLabel(value)} />
            ))}
            <Tab value="ready" label={t("invoices.tabs.ready")} />
          </TabsList>
          <TabsPanel value={tab}>
            <div className="pt-5">
              {tab === "ready" ? (
                <ReadyTab workspaceSlug={workspaceSlug} />
              ) : (
                <InvoiceList workspaceSlug={workspaceSlug} filters={filters} onNew={() => setOpenWizard("new")} />
              )}
            </div>
          </TabsPanel>
        </Tabs>
      </>
    );
  };

  return (
    <>
      <PageHead title={currentWorkspace?.name ? `${currentWorkspace.name} - ${t("invoices.title")}` : undefined} />
      <AppHeader
        header={
          <Header>
            <Header.LeftItem>
              <Breadcrumbs>
                <Breadcrumbs.Item
                  component={
                    <BreadcrumbLink
                      label={t("invoices.title")}
                      icon={<ReceiptOutline className="size-4 text-tertiary" />}
                      isLast
                    />
                  }
                />
              </Breadcrumbs>
            </Header.LeftItem>
            <Header.RightItem>
              {canView && seesAll && canStart && (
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
                    <MenuItem label={t("payments.bank.action")} onClick={() => setOpenWizard("bank")} />
                    <MenuItem label={t("who_owes.export.action")} onClick={() => setOpenWizard("export")} />
                  </MenuContent>
                </Menu>
              )}
              {canView && canStart && (
                <Button
                  variant="primary"
                  size="md"
                  stretch="auto"
                  label={t("invoices.new")}
                  onClick={() => setOpenWizard("new")}
                />
              )}
            </Header.RightItem>
          </Header>
        }
      />
      <ContentWrapper>
        <div className="flex flex-col gap-6 px-page-x py-6">{renderContent()}</div>
      </ContentWrapper>
      {canView && (
        <NewInvoiceWizard
          workspaceSlug={workspaceSlug}
          isOpen={openWizard === "new"}
          onClose={() => setOpenWizard(undefined)}
        />
      )}
      {canView && seesAll && (
        <>
          <BankWizard
            workspaceSlug={workspaceSlug}
            isOpen={openWizard === "bank"}
            onClose={() => setOpenWizard(undefined)}
          />
          <ExportDialog
            workspaceSlug={workspaceSlug}
            isOpen={openWizard === "export"}
            onClose={() => setOpenWizard(undefined)}
          />
        </>
      )}
      {canView && isAdmin && (
        <SetupWizard
          workspaceSlug={workspaceSlug}
          isOpen={openWizard === "setup"}
          onClose={() => setOpenWizard(undefined)}
        />
      )}
    </>
  );
});
