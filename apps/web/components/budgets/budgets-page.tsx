/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useState } from "react";
import { sortBy, uniqBy } from "lodash-es";
import { observer } from "mobx-react";
import Link from "next/link";
// plane imports
import { Button } from "@makeplane/propel/components/button";
import { Checkbox } from "@makeplane/propel/components/checkbox";
import { Icon } from "@makeplane/propel/components/icon";
import { IconButton } from "@makeplane/propel/components/icon-button";
import { SelectField } from "@makeplane/propel/components/select-field";
import { SwitchField } from "@makeplane/propel/components/switch-field";
import { DownloadOutline, PieOutline } from "@makeplane/propel/icons";
import { Breadcrumbs } from "@plane/blocks/breadcrumb";
import { EmptyStateCompact, EmptyStateDetailed } from "@plane/blocks/empty-state";
import { Header } from "@plane/blocks/layout";
import { useTranslation } from "@plane/i18n";
import type { TBudget, TBudgetState } from "@plane/types";
// components
import { NotAuthorizedView } from "@/components/auth-screens/not-authorized-view";
import { PortalListLoader, PortalLoadError } from "@/components/client-portal/portal/load-states";
import { BreadcrumbLink } from "@/components/common/breadcrumb-link";
import type { DataTableColumn } from "@/components/common/data-table";
import { DataTable } from "@/components/common/data-table";
import { AppHeader } from "@/components/core/app-header";
import { ContentWrapper } from "@/components/core/content-wrapper";
import { PageHead } from "@/components/core/page-title";
import { ProfitDoubt, useProfitDoubt } from "@/components/profit/profit-doubt";
import { useMargin } from "@/components/profit/profit-tab";
import { today, useDuration } from "@/components/time-tracking/helper";
import { numberColumn } from "@/components/time-tracking/report-table";
// helpers
import type { TCsvColumn } from "@/helpers/csv.helper";
import { downloadCsv } from "@/helpers/csv.helper";
// hooks
import { useWorkspace } from "@/hooks/store/use-workspace";
import { useUserPermissions } from "@/hooks/store/user";
import { useBudgets } from "@/hooks/use-budgets";
import useLocalStorage from "@/hooks/use-local-storage";
import { useMoneyAccess } from "@/hooks/use-money-access";
// local imports
import { AttentionBadge } from "./attention-badge";
import { BudgetBar } from "./budget-bar";
import { FinishManyDialog } from "./finish-many-dialog";
import { getBarMinutes, useDay, useMoney, useMoneyLabel } from "./helper";
import { NewBudgetWizard } from "./new-budget-wizard";
import { PickedBar } from "./picked-bar";
import { useBudgetLabel, usePeriodName } from "./retainer/helper";
import { RetainerBadges } from "./retainer/retainer-badge";
import { isPausedOn } from "./retainer/terms";

const ALL = "all";
const STATES: (TBudgetState | typeof ALL)[] = ["active", "finished", ALL];

const toHours = (minutes: number | null) => (minutes === null ? "" : Number((minutes / 60).toFixed(2)));

const canFinish = ({ can_edit, state }: TBudget) => can_edit && state === "active";

/** Every budget with what's left, the ones that need a look first. */
export const BudgetsPage = observer(function BudgetsPage(props: { workspaceSlug: string }) {
  const { workspaceSlug } = props;
  // states
  const [state, setState] = useState<TBudgetState | typeof ALL>("active");
  const [client, setClient] = useState(ALL);
  const [isWizardOpen, setIsWizardOpen] = useState(false);
  const [selected, setSelected] = useState<string[]>([]);
  const [isFinishing, setIsFinishing] = useState(false);
  // store hooks
  const { currentWorkspace } = useWorkspace();
  const { workspaceUserInfo } = useUserPermissions();
  // hooks
  const { seesAll } = useMoneyAccess(workspaceSlug);
  const { storedValue: wantsProfit, setValue: setWantsProfit } = useLocalStorage("budgets_show_profit", false);
  const showsProfit = seesAll && Boolean(wantsProfit);
  const { data, error, mutate, canView } = useBudgets(workspaceSlug, showsProfit);
  const { t } = useTranslation();
  const formatDay = useDay();
  const formatDuration = useDuration();
  const formatMoney = useMoney();
  const getHoursLabel = useBudgetLabel();
  const getMoneyLabel = useMoneyLabel();
  const getPeriodName = usePeriodName();
  const formatMargin = useMargin();
  const getProfitDoubt = useProfitDoubt();
  if (workspaceUserInfo && !canView) return <NotAuthorizedView section="general" />;
  // derived values
  const budgets = data?.budgets ?? [];
  const canCreate = Boolean(data?.can_create);
  const clients = sortBy(uniqBy(budgets, "client_id"), ({ client_name }) => client_name.toLowerCase());
  const rows = budgets.filter(
    (budget) => (state === ALL || budget.state === state) && (client === ALL || budget.client_id === client)
  );
  const showsMoney = rows.some(({ used }) => used !== undefined);
  const open = rows.filter(canFinish);
  // Only what's on screen counts
  const picked = open.filter(({ id }) => selected.includes(id));
  const newBudget = canCreate && (
    <Button variant="primary" size="md" stretch="auto" label={t("budgets.new")} onClick={() => setIsWizardOpen(true)} />
  );

  const day = today();
  /** In a pause nothing is left to use, whatever the last month ended with. */
  const renderHours = (budget: TBudget) =>
    isPausedOn(budget, day) ? <RetainerBadges budget={budget} today={day} /> : getHoursLabel(budget);

  const renderProfit = ({ profit, currency }: TBudget) =>
    profit ? (
      <span className={Number(profit) < 0 ? "text-danger-primary" : undefined}>{formatMoney(profit, currency)}</span>
    ) : (
      "–"
    );

  const columns: DataTableColumn<TBudget>[] = [
    ...(open.length > 0
      ? [
          {
            key: "select",
            content: "",
            thRender: () => (
              <Checkbox
                aria-label={t("budget_actions.many.select_all")}
                checked={picked.length === open.length}
                indeterminate={picked.length > 0 && picked.length < open.length}
                onCheckedChange={(isOn) => setSelected(isOn ? open.map(({ id }) => id) : [])}
              />
            ),
            tdRender: (budget: TBudget) =>
              canFinish(budget) && (
                <Checkbox
                  aria-label={t("budgets.time.select", { name: budget.name })}
                  checked={selected.includes(budget.id)}
                  onCheckedChange={(isOn) =>
                    setSelected(isOn ? [...selected, budget.id] : selected.filter((id) => id !== budget.id))
                  }
                />
              ),
          },
        ]
      : []),
    {
      key: "name",
      content: t("budgets.list.name"),
      tdRender: (budget) => (
        <span className="flex max-w-[min(16rem,56vw)] min-w-44 flex-col">
          <Link
            href={`/${workspaceSlug}/budgets/${budget.id}/`}
            className="truncate text-body-xs-medium text-primary hover:underline"
          >
            {budget.name}
          </Link>
          <span className="truncate text-caption-md-regular text-tertiary">
            {[budget.number, budget.client_name, budget.project_name].filter(Boolean).join(" · ")}
          </span>
          {/* On a phone the other columns are out of sight, and this is what people come for */}
          <span className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 sm:hidden">
            <span className="text-body-xs-regular text-secondary tabular-nums">{renderHours(budget)}</span>
            <AttentionBadge budget={budget} />
          </span>
          {showsProfit && (
            <span className="mt-1 flex flex-col gap-0.5 whitespace-normal sm:hidden">
              <span className="flex flex-wrap gap-x-3 text-body-xs-regular whitespace-nowrap text-secondary tabular-nums">
                <span>
                  {t("profit.profit")}: {renderProfit(budget)}
                </span>
                <span>
                  {t("profit.margin")}: {formatMargin(budget.margin)}
                </span>
              </span>
              {getProfitDoubt(budget) && (
                <span className="text-caption-md-regular text-warning-primary">{getProfitDoubt(budget)}</span>
              )}
            </span>
          )}
        </span>
      ),
    },
    {
      key: "hours",
      content: t("budgets.list.hours"),
      tdRender: (budget) => (
        <span className="flex w-36 flex-col gap-1.5 py-1">
          <span className="flex flex-wrap gap-1 text-body-xs-regular whitespace-normal text-secondary tabular-nums">
            {renderHours(budget)}
          </span>
          {budget.planned_minutes !== null && !isPausedOn(budget, day) && (
            <BudgetBar
              used={getBarMinutes(budget)}
              total={budget.planned_minutes}
              nearly={budget.warn_first}
              waitingMinutes={budget.waiting_minutes}
              label={`${budget.name}: ${getHoursLabel(budget)}`}
            />
          )}
          {budget.waiting_minutes > 0 && (
            <span className="text-caption-md-regular whitespace-normal text-tertiary tabular-nums">
              {t("time_weeks.budget.waiting", { hours: formatDuration(budget.waiting_minutes) })}
            </span>
          )}
          {budget.planned_minutes !== null && budget.used_open_minutes > 0 && (
            <span className="text-caption-md-regular whitespace-normal text-tertiary tabular-nums">
              {t("budgets.left.hours_open", { hours: formatDuration(budget.used_open_minutes) })}
            </span>
          )}
        </span>
      ),
    },
    ...(showsMoney
      ? [
          {
            key: "money",
            content: t("budgets.list.money"),
            tdRender: ({ used, left, total, currency, used_of_total, used_open, every, period }: TBudget) => {
              if (used === undefined) return <span className="text-body-xs-regular text-tertiary">–</span>;
              // The fee of a month is the same however much is used of it
              if (every && period?.fee)
                return (
                  <span className="flex min-w-36 flex-col tabular-nums">
                    <span className="text-body-xs-regular text-secondary">
                      {t("retainers.answer.fee", {
                        amount: formatMoney(period.fee, currency),
                        period: getPeriodName(period, every, true),
                      })}
                    </span>
                    {Number(period.extra) > 0 && (
                      <span className="text-caption-md-regular text-tertiary">
                        {t("retainers.answer.extra", { amount: formatMoney(period.extra ?? 0, currency) })}
                      </span>
                    )}
                  </span>
                );
              return (
                <span className="flex min-w-36 flex-col tabular-nums">
                  <span className="text-body-xs-regular text-secondary">
                    {getMoneyLabel({ used, left: left ?? null }, currency)}
                  </span>
                  {total && (
                    <span className="text-caption-md-regular text-tertiary">
                      {t("budgets.left.money_used_of", {
                        used: formatMoney(used_of_total ?? 0, currency),
                        total: formatMoney(total, currency),
                      })}
                    </span>
                  )}
                  {total && Number(used_open) > 0 && (
                    <span className="text-caption-md-regular text-tertiary">
                      {t("budgets.left.money_open", { amount: formatMoney(used_open ?? 0, currency) })}
                    </span>
                  )}
                </span>
              );
            },
          },
        ]
      : []),
    ...(showsProfit
      ? [
          numberColumn<TBudget>("profit", t("profit.profit"), (budget) => {
            const doubt = getProfitDoubt(budget);
            return (
              <span className="flex items-center justify-end gap-1 whitespace-nowrap">
                {doubt && <ProfitDoubt text={doubt} />}
                {renderProfit(budget)}
              </span>
            );
          }),
          numberColumn<TBudget>("margin", t("profit.margin"), ({ margin }) => formatMargin(margin)),
        ]
      : []),
    {
      key: "ends",
      content: t("budgets.list.ends"),
      tdRender: ({ ends_on }) => (
        <span className="text-body-xs-regular whitespace-nowrap text-secondary">
          {ends_on ? formatDay(ends_on) : "–"}
        </span>
      ),
    },
    {
      key: "attention",
      content: "",
      tdRender: (budget) => (
        <span className="flex justify-end max-sm:hidden">
          <AttentionBadge budget={budget} />
        </span>
      ),
    },
  ];

  const handleDownload = () => {
    const csv: TCsvColumn<TBudget>[] = [
      { label: t("budgets.list.number"), value: ({ number }) => number },
      { label: t("budgets.list.name"), value: ({ name }) => name },
      { label: t("budgets.edit.client"), value: ({ client_name }) => client_name },
      { label: t("budgets.edit.project"), value: ({ project_name }) => project_name ?? "" },
      { label: t("retainers.kind.label"), value: ({ kind }) => t(`retainers.kind.${kind}`) },
      { label: t("budgets.list.state"), value: (budget) => t(`budgets.list.${budget.state}`) },
      { label: t("budgets.list.starts"), value: ({ starts_on }) => starts_on ?? "" },
      { label: t("budgets.list.ends"), value: ({ ends_on }) => ends_on ?? "" },
      {
        label: t("retainers.kind.period"),
        value: ({ period, every }) => (period ? getPeriodName(period, every) : ""),
      },
      { label: t("budgets.list.planned_hours"), value: ({ planned_minutes }) => toHours(planned_minutes) },
      { label: t("budgets.list.used_hours"), value: ({ used_minutes }) => toHours(used_minutes) },
      { label: t("budgets.list.left_hours"), value: ({ left_minutes }) => toHours(left_minutes) },
      ...(showsMoney
        ? [
            { label: t("budgets.list.currency"), value: ({ currency }: TBudget) => currency },
            { label: t("budgets.list.total"), value: ({ total }: TBudget) => (total ? Number(total) : "") },
            { label: t("budgets.list.used_money"), value: ({ used }: TBudget) => (used ? Number(used) : "") },
            { label: t("budgets.list.left_money"), value: ({ left }: TBudget) => (left ? Number(left) : "") },
          ]
        : []),
      ...(showsProfit
        ? [
            { label: t("profit.profit"), value: ({ profit }: TBudget) => (profit ? Number(profit) : "") },
            { label: t("profit.margin"), value: ({ margin }: TBudget) => (margin ? Number(margin) : "") },
          ]
        : []),
    ];
    downloadCsv(`${workspaceSlug}-budgets-${today()}`, csv, rows);
  };

  return (
    <>
      <PageHead title={currentWorkspace?.name ? `${currentWorkspace.name} - ${t("budgets.title")}` : undefined} />
      <NewBudgetWizard workspaceSlug={workspaceSlug} isOpen={isWizardOpen} onClose={() => setIsWizardOpen(false)} />
      <AppHeader
        header={
          <Header>
            <Header.LeftItem>
              <Breadcrumbs>
                <Breadcrumbs.Item
                  component={
                    <BreadcrumbLink
                      label={t("budgets.title")}
                      icon={<PieOutline className="size-4 text-tertiary" />}
                      isLast
                    />
                  }
                />
              </Breadcrumbs>
            </Header.LeftItem>
            <Header.RightItem>
              {budgets.length > 0 && (
                <>
                  <span className="max-sm:hidden">
                    <Button
                      variant="secondary"
                      size="md"
                      stretch="auto"
                      label={t("budgets.download")}
                      disabled={rows.length === 0}
                      onClick={handleDownload}
                    />
                  </span>
                  <span className="sm:hidden">
                    <IconButton
                      variant="secondary"
                      size="md"
                      aria-label={t("budgets.download")}
                      icon={<Icon icon={DownloadOutline} />}
                      disabled={rows.length === 0}
                      onClick={handleDownload}
                    />
                  </span>
                </>
              )}
              {newBudget}
            </Header.RightItem>
          </Header>
        }
      />
      <ContentWrapper>
        {data && budgets.length === 0 ? (
          <EmptyStateDetailed
            align="center"
            assetKey="budget"
            title={t("budgets.list.empty_title")}
            description={t(canCreate ? "budgets.list.empty_description" : "budgets.list.empty_description_member")}
            actions={
              canCreate
                ? [{ label: t("budgets.new"), variant: "primary", onClick: () => setIsWizardOpen(true) }]
                : undefined
            }
          />
        ) : (
          <div className="flex flex-col gap-6 px-page-x py-6">
            {data ? (
              <>
                <div className="flex flex-wrap items-center gap-2">
                  <SelectField
                    width="fit"
                    size="md"
                    aria-label={t("budgets.list.state")}
                    options={STATES.map((value) => ({ value, label: t(`budgets.list.${value}`) }))}
                    value={state}
                    onValueChange={(value) => setState(value ?? ALL)}
                  />
                  {clients.length > 1 && (
                    <SelectField
                      width="fit"
                      size="md"
                      aria-label={t("budgets.edit.client")}
                      options={[
                        { value: ALL, label: t("time.report.all_clients") },
                        ...clients.map(({ client_id, client_name }) => ({ value: client_id, label: client_name })),
                      ]}
                      value={client}
                      onValueChange={(value) => setClient(value ?? ALL)}
                    />
                  )}
                  {seesAll && (
                    <SwitchField
                      size="md"
                      switchSize="sm"
                      label={t("profit.show")}
                      checked={showsProfit}
                      onCheckedChange={(isOn) => setWantsProfit(isOn)}
                    />
                  )}
                </div>
                <PickedBar count={picked.length} onClear={() => setSelected([])}>
                  <Button
                    variant="primary"
                    size="md"
                    stretch="auto"
                    label={t("budget_actions.many.action")}
                    onClick={() => setIsFinishing(true)}
                  />
                </PickedBar>
                {rows.length > 0 ? (
                  <DataTable<TBudget> columns={columns} data={rows} keyExtractor={({ id }) => id} />
                ) : (
                  <EmptyStateCompact assetKey="search" title={t("budgets.list.nothing")} rootClassName="py-16" />
                )}
              </>
            ) : error ? (
              <PortalLoadError onRetry={() => void mutate()} />
            ) : (
              <PortalListLoader />
            )}
          </div>
        )}
      </ContentWrapper>
      <FinishManyDialog
        workspaceSlug={workspaceSlug}
        budgets={picked}
        isOpen={isFinishing}
        onFinished={setSelected}
        onClose={() => setIsFinishing(false)}
      />
    </>
  );
});
