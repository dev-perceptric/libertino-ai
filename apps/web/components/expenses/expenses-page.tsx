/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useState } from "react";
import { observer } from "mobx-react";
// plane imports
import { Button } from "@makeplane/propel/components/button";
import { Icon } from "@makeplane/propel/components/icon";
import { IconButton } from "@makeplane/propel/components/icon-button";
import { SelectField } from "@makeplane/propel/components/select-field";
import { DownloadOutline, BillingsOutline } from "@makeplane/propel/icons";
import { EUserPermissions } from "@plane/constants";
import { Breadcrumbs } from "@plane/blocks/breadcrumb";
import { EmptyStateCompact, EmptyStateDetailed } from "@plane/blocks/empty-state";
import { Header } from "@plane/blocks/layout";
import { useTranslation } from "@plane/i18n";
import type { TExpense, TExpenseFilters, TPlacedExpenses } from "@plane/types";
import { EXPENSE_STATES } from "@plane/types";
// components
import { NotAuthorizedView } from "@/components/auth-screens/not-authorized-view";
import { useMoney } from "@/components/budgets/helper";
import { PickedBar } from "@/components/budgets/picked-bar";
import { BreadcrumbLink } from "@/components/common/breadcrumb-link";
import { AppHeader } from "@/components/core/app-header";
import { ContentWrapper } from "@/components/core/content-wrapper";
import { PageHead } from "@/components/core/page-title";
import { showTimeError, today } from "@/components/time-tracking/helper";
// helpers
import type { TCsvColumn } from "@/helpers/csv.helper";
import { downloadCsv } from "@/helpers/csv.helper";
// hooks
import { useMember } from "@/hooks/store/use-member";
import { useWorkspace } from "@/hooks/store/use-workspace";
import { useUserPermissions } from "@/hooks/store/user";
import { useBudgets } from "@/hooks/use-budgets";
import { useClients } from "@/hooks/use-clients";
import { loadExpenses, useExpense, useExpenses } from "@/hooks/use-expenses";
import { useIsModuleOn } from "@/hooks/use-modules";
import { useMoneyAccess } from "@/hooks/use-money-access";
// local imports
import type { TOpenExpense } from "./expense-dialog";
import { ExpenseDialog } from "./expense-dialog";
import { ExpenseList } from "./expense-list";
import { PlaceDialog } from "./place-dialog";
import { useExpensesAddress } from "./use-expenses-address";

const showsBilled = (rows: TExpense[]) => rows.some(({ billable_amount: billed }) => billed !== undefined);

const ALL = "all";
const FIRST_PAGE = 50;

/** Everything the agency bought, for clients and for itself. People without access to money see their own. */
export const ExpensesPage = observer(function ExpensesPage(props: { workspaceSlug: string }) {
  const { workspaceSlug } = props;
  // states
  const [opened, setOpened] = useState<TOpenExpense | undefined>();
  const [selected, setSelected] = useState<string[]>([]);
  const [refused, setRefused] = useState<TPlacedExpenses["refused"]>([]);
  const [isPlacing, setIsPlacing] = useState(false);
  const [isDownloading, setIsDownloading] = useState(false);
  // store hooks
  const { currentWorkspace } = useWorkspace();
  const { workspaceUserInfo } = useUserPermissions();
  const { workspace, getUserDetails } = useMember();
  // hooks
  const { filters, show, isAsking, expenseId } = useExpensesAddress(workspaceSlug);
  const { data, canView } = useExpenses(workspaceSlug, filters, FIRST_PAGE);
  const { data: budgetList } = useBudgets(workspaceSlug);
  const { data: clients } = useClients(workspaceSlug);
  const { seesAll } = useMoneyAccess(workspaceSlug);
  const isBillingOn = useIsModuleOn(workspaceSlug, "billing");
  const { t } = useTranslation();
  const formatMoney = useMoney();
  const linked = useExpense(workspaceSlug, expenseId, (error) => {
    showTimeError(t("client_portal.common.load_failed"), error, t("client_portal.common.try_again"));
    show(filters);
  });
  if (workspaceUserInfo && !canView) return <NotAuthorizedView section="general" />;
  // derived values
  const hasFilters = Object.keys(filters).length > 0;
  const isEmpty = data?.total === 0 && !hasFilters;
  // An owner also sees what others added on their budgets
  const seesOnlyOwn = !seesAll && !budgetList?.budgets.some(({ used }) => used !== undefined);
  const canPlace = filters.state === "unplaced";
  const picked = data?.results.filter(({ id }) => selected.includes(id)) ?? [];
  const clientIds = new Set(picked.map(({ client }) => client?.id));
  const people = (workspace.workspaceMemberIds ?? []).flatMap((id) => {
    const member = workspace.getWorkspaceMemberDetails(id);
    const details = getUserDetails(id);
    return details && Number(member?.role) >= EUserPermissions.MEMBER
      ? [{ value: id, label: `${details.first_name ?? ""} ${details.last_name ?? ""}`.trim() || details.display_name }]
      : [];
  });
  const getOpen = (): TOpenExpense | undefined => {
    if (isAsking) return { place: { budget_id: filters.budget ?? null, client_id: filters.client ?? null } };
    return linked ? { expense: linked } : opened;
  };

  const showFilters = (change: Record<keyof TExpenseFilters, string | null> | Partial<TExpenseFilters>) => {
    setSelected([]);
    setRefused([]);
    show({ ...filters, ...change } as TExpenseFilters);
  };
  const add = () => show(filters, true);
  const close = () => {
    setOpened(undefined);
    if (isAsking || expenseId) show(filters);
  };

  const renderFilter = (
    name: keyof TExpenseFilters,
    label: string,
    all: string,
    options: { value: string; label: string }[]
  ) => (
    <SelectField
      width="fit"
      size="md"
      aria-label={label}
      options={[{ value: ALL, label: all }, ...options]}
      value={filters[name] ?? ALL}
      onValueChange={(value) => showFilters({ [name]: !value || value === ALL ? undefined : value })}
    />
  );

  const handleDownload = async () => {
    setIsDownloading(true);
    try {
      const { results } = await loadExpenses(workspaceSlug, filters, data?.total ?? 0);
      const csv: TCsvColumn<TExpense>[] = [
        { label: t("expenses.list.number"), value: ({ number }) => number },
        { label: t("expenses.fields.date"), value: ({ date }) => date },
        { label: t("expenses.list.what"), value: ({ text }) => text },
        { label: t("expenses.fields.vendor"), value: ({ vendor }) => vendor },
        { label: t("budgets.edit.client"), value: ({ client }) => client?.name ?? "" },
        { label: t("budgets.list.name"), value: ({ budget }) => budget?.name ?? "" },
        { label: t("budgets.entry.line"), value: ({ line }) => line?.name ?? "" },
        { label: t("expenses.list.person"), value: ({ person }) => person?.name ?? "" },
        { label: t("expenses.fields.amount"), value: ({ amount }) => Number(amount) },
        { label: t("expenses.fields.tax"), value: ({ tax }) => Number(tax) },
        { label: t("budgets.list.currency"), value: ({ currency }) => currency },
        { label: t("expenses.list.without_tax"), value: ({ net_amount }) => Number(net_amount) },
        ...(showsBilled(results)
          ? [{ label: t("expenses.list.billed"), value: (row: TExpense) => Number(row.billable_amount ?? 0) }]
          : []),
        {
          label: `${t("budgets.list.currency")} (${t("budgets.list.name")})`,
          value: ({ budget, currency }) => budget?.currency ?? currency,
        },
        { label: t("budgets.list.state"), value: ({ state }) => t(`expenses.state.${state}`) },
      ];
      downloadCsv(`${workspaceSlug}-expenses-${today()}`, csv, results);
    } catch (error) {
      showTimeError(t("time.report.download_failed"), error, t("client_portal.common.try_again"));
    }
    setIsDownloading(false);
  };

  return (
    <>
      <PageHead title={currentWorkspace?.name ? `${currentWorkspace.name} - ${t("expenses.title")}` : undefined} />
      <AppHeader
        header={
          <Header>
            <Header.LeftItem>
              <Breadcrumbs>
                <Breadcrumbs.Item
                  component={
                    <BreadcrumbLink
                      label={t("expenses.title")}
                      icon={<BillingsOutline className="size-4 text-tertiary" />}
                      isLast
                    />
                  }
                />
              </Breadcrumbs>
            </Header.LeftItem>
            <Header.RightItem>
              {Boolean(data?.total) && (
                <>
                  <span className="max-sm:hidden">
                    <Button
                      variant="secondary"
                      size="md"
                      stretch="auto"
                      label={t("budgets.download")}
                      loading={isDownloading}
                      onClick={() => void handleDownload()}
                    />
                  </span>
                  <span className="sm:hidden">
                    <IconButton
                      variant="secondary"
                      size="md"
                      aria-label={t("budgets.download")}
                      icon={<Icon icon={DownloadOutline} />}
                      disabled={isDownloading}
                      onClick={() => void handleDownload()}
                    />
                  </span>
                </>
              )}
              <span className="max-sm:hidden">
                <Button variant="primary" size="md" stretch="auto" label={t("expenses.add")} onClick={add} />
              </span>
              {/* A phone only has room for one word next to the title */}
              <span className="sm:hidden">
                <Button variant="primary" size="md" stretch="auto" label={t("expenses.add_short")} onClick={add} />
              </span>
            </Header.RightItem>
          </Header>
        }
      />
      <ContentWrapper>
        {isEmpty ? (
          <EmptyStateDetailed
            align="center"
            assetKey="expense"
            title={t("expenses.list.empty_title")}
            description={t(isBillingOn ? "expenses.list.empty_billing" : "expenses.list.empty")}
            actions={[{ label: t("expenses.add"), variant: "primary", onClick: add }]}
          />
        ) : (
          <div className="flex flex-col gap-5 px-page-x py-6">
            <div className="flex flex-wrap items-center gap-2">
              {renderFilter(
                "state",
                t("budgets.list.state"),
                t("expenses.state.all"),
                // Without invoices nothing is on one
                EXPENSE_STATES.filter((state) => state !== "invoiced" || isBillingOn).map((state) => ({
                  value: state,
                  label: t(`expenses.state.${state}`),
                }))
              )}
              {renderFilter(
                "budget",
                t("budgets.list.name"),
                t("budgets.list.all"),
                (budgetList?.budgets ?? []).map(({ id, name }) => ({ value: id, label: name }))
              )}
              {renderFilter(
                "client",
                t("budgets.edit.client"),
                t("time.report.all_clients"),
                (clients ?? []).map(({ id, name }) => ({ value: id, label: name }))
              )}
              {seesAll && renderFilter("person", t("expenses.list.person"), t("expenses.list.everyone"), people)}
            </div>
            {seesOnlyOwn && <p className="text-body-sm-regular text-tertiary">{t("expenses.list.only_yours")}</p>}
            {Boolean(data?.total) && data?.totals && (
              <ul className="flex flex-wrap gap-x-6 gap-y-1 text-body-sm-regular text-secondary tabular-nums">
                {data.totals.map(({ currency, net_amount, billable_amount }) => (
                  <li key={currency}>
                    {t("expenses.list.totals", {
                      spent: formatMoney(net_amount, currency),
                      billed: formatMoney(billable_amount, currency),
                    })}
                  </li>
                ))}
              </ul>
            )}
            {canPlace && (
              <PickedBar count={selected.length} onClear={() => setSelected([])}>
                <Button
                  variant="primary"
                  size="md"
                  stretch="auto"
                  label={t("expenses.place.action")}
                  onClick={() => setIsPlacing(true)}
                />
              </PickedBar>
            )}
            {refused.length > 0 && (
              <p role="alert" className="text-body-sm-regular text-danger-primary">
                {t("expenses.place.refused", { count: refused.length })}
              </p>
            )}
            <ExpenseList
              key={JSON.stringify(filters)}
              workspaceSlug={workspaceSlug}
              filters={filters}
              selection={canPlace ? { selected, onChange: setSelected } : undefined}
              problems={Object.fromEntries(refused.map(({ id, error }) => [id, error]))}
              onOpen={(expense) => setOpened({ expense })}
              empty={<EmptyStateCompact assetKey="search" title={t("expenses.list.nothing")} rootClassName="py-16" />}
            />
          </div>
        )}
      </ContentWrapper>
      <ExpenseDialog workspaceSlug={workspaceSlug} open={getOpen()} onClose={close} />
      <PlaceDialog
        workspaceSlug={workspaceSlug}
        expenseIds={selected}
        clientId={clientIds.size === 1 ? [...clientIds][0] : undefined}
        isOpen={isPlacing}
        onPlaced={(left) => {
          setRefused(left);
          setSelected(left.map(({ id }) => id));
        }}
        onClose={() => setIsPlacing(false)}
      />
    </>
  );
});
