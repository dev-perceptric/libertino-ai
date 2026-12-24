/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import type { ReactNode } from "react";
import { observer } from "mobx-react";
// plane imports
import { Button } from "@makeplane/propel/components/button";
import { useTranslation } from "@plane/i18n";
import { EmptyStateCompact } from "@plane/blocks/empty-state";
import type { TBudgetDetail, TProfitLine, TProfitSums } from "@plane/types";
import { cn } from "@plane/utils";
// components
import { useMoney, useNumbers } from "@/components/budgets/helper";
import { PortalListLoader, PortalLoadError } from "@/components/client-portal/portal/load-states";
import type { DataTableColumn } from "@/components/common/data-table";
import { DataTable } from "@/components/common/data-table";
import { Warning } from "@/components/time-off/preview-lines";
import { numberColumn } from "@/components/time-tracking/report-table";
// hooks
import { useProfit } from "@/hooks/use-profit";
// local imports
import { PeopleWithoutCost } from "./people-without-cost";

const ALL = "all";
const NOTHING = "–";

type TSums = Pick<TProfitSums, "earned" | "cost" | "profit"> & Partial<Pick<TProfitSums, "margin" | "hour_brought_in">>;
type TRow = TSums & Partial<Pick<TProfitLine, "hour_agreed">> & { id: string; name: string; isTotal?: boolean };

type Props = {
  workspaceSlug: string;
  budget: TBudgetDetail;
  /** Every month of a retainer together */
  isAll: boolean;
  onShowAll: (isAll: boolean) => void;
};

/** How to write a margin, such as "42%". */
export const useMargin = () => {
  const { write } = useNumbers();
  const { t } = useTranslation();
  return (margin: string | null | undefined) =>
    margin ? t("budget_history.percent", { number: write(margin) }) : NOTHING;
};

const isLess = ({ hour_brought_in: brought, hour_agreed: agreed }: TRow) =>
  Boolean(brought && agreed) && Number(brought) < Number(agreed);

/** What's left of a budget after what people and expenses cost. Only for people who see all money. */
export const ProfitTab = observer(function ProfitTab(props: Props) {
  const { workspaceSlug, budget, isAll, onShowAll } = props;
  const { every, currency } = budget;
  // hooks
  const { data, error, mutate } = useProfit(workspaceSlug, budget.id, isAll ? ALL : budget.period?.id);
  const { t } = useTranslation();
  const formatMoney = useMoney();
  const formatMargin = useMargin();

  if (!data) return error ? <PortalLoadError onRetry={() => void mutate()} /> : <PortalListLoader />;
  // derived values
  const { total, lines, off_lines: offLines } = data;
  const money = (amount: string | null | undefined) => (amount ? formatMoney(amount, currency) : NOTHING);
  const isEmpty = !total.worked_minutes && !Number(total.cost) && !Number(total.earned);
  const rows: TRow[] = [
    ...lines,
    ...(offLines ? [{ ...offLines, id: "off", name: t("expenses.lines.none") }] : []),
    { ...total, id: "total", name: t("budgets.line.totals"), isTotal: true },
  ];

  const renderHour = (row: TRow) => (
    <span className={cn("flex flex-col items-end", isLess(row) && "text-warning-primary")}>
      {money(row.hour_brought_in)}
      {isLess(row) && <span className="text-caption-md-regular">{t("profit.less")}</span>}
    </span>
  );

  const renderNumber = (row: TRow, content: ReactNode) => (
    <span className={cn("tabular-nums", row.isTotal && "font-semibold text-primary")}>{content}</span>
  );

  const columns: DataTableColumn<TRow>[] = [
    {
      key: "name",
      content: t("budgets.line.label"),
      tdRender: ({ name, isTotal }) => (
        <span
          title={name}
          className={cn(
            "block max-w-72 min-w-32 truncate text-primary",
            isTotal ? "text-body-xs-semibold" : "text-body-xs-medium"
          )}
        >
          {name}
        </span>
      ),
    },
    numberColumn<TRow>("earned", t("profit.earned"), (row) => renderNumber(row, money(row.earned))),
    numberColumn<TRow>("cost", t("profit.cost"), (row) => renderNumber(row, money(row.cost))),
    numberColumn<TRow>("profit", t("profit.profit"), (row) =>
      renderNumber(
        row,
        <span className={cn(Number(row.profit) < 0 && "text-danger-primary")}>{money(row.profit)}</span>
      )
    ),
    numberColumn<TRow>("margin", t("profit.margin"), (row) => renderNumber(row, formatMargin(row.margin))),
    numberColumn<TRow>("hour", t("profit.hour"), (row) => renderNumber(row, renderHour(row))),
    numberColumn<TRow>("agreed", t("profit.agreed"), (row) => renderNumber(row, money(row.hour_agreed))),
  ];

  const facts = [
    { label: t("profit.earned"), value: money(total.earned) },
    {
      label: t("profit.cost"),
      value: money(total.cost),
      note: t("profit.split", { people: money(total.people_cost), expenses: money(total.expense_cost) }),
    },
    { label: t("profit.profit"), value: money(total.profit), isBad: Number(total.profit) < 0 },
    { label: t("profit.margin"), value: formatMargin(total.margin), isBad: Number(total.margin) < 0 },
  ];

  return (
    <div className="flex flex-col gap-6">
      {every && (
        <span className="self-start">
          <Button
            variant="secondary"
            size="md"
            stretch="auto"
            label={t(isAll ? "profit.one_month" : "profit.all_months", { every })}
            onClick={() => onShowAll(!isAll)}
          />
        </span>
      )}
      {data.other_costs.length > 0 && (
        <Warning
          text={t("profit.other_currency", {
            costs: data.other_costs.map((cost) => cost.currency).join(", "),
            budget: currency,
          })}
        />
      )}
      <PeopleWithoutCost workspaceSlug={workspaceSlug} people={data.people_without_cost} />
      {isEmpty ? (
        <EmptyStateCompact assetKey="chart" title={t("profit.empty")} rootClassName="py-16" />
      ) : (
        <>
          <dl className="grid grid-cols-2 gap-3 xl:grid-cols-4">
            {facts.map(({ label, value, note, isBad }) => (
              <div
                key={label}
                className="flex min-w-0 flex-col gap-1 rounded-lg border border-subtle px-4 py-3.5 sm:px-5"
              >
                <dt className="text-body-xs-regular text-tertiary">{label}</dt>
                <dd
                  className={cn(
                    "text-h5-semibold break-words tabular-nums sm:text-h4-semibold",
                    isBad ? "text-danger-primary" : "text-primary"
                  )}
                >
                  {value}
                </dd>
                {note && <dd className="text-caption-md-regular text-tertiary tabular-nums">{note}</dd>}
              </div>
            ))}
          </dl>
          <section className="flex flex-col gap-3">
            <h2 className="text-body-md-semibold text-primary">{t("budgets.left.by_line")}</h2>
            <div className="max-sm:hidden">
              <DataTable<TRow> columns={columns} data={rows} keyExtractor={({ id }) => id} />
            </div>
            <ul className="flex flex-col divide-y divide-subtle rounded-lg border border-subtle sm:hidden">
              {rows.map((row) => (
                <li key={row.id} className="flex flex-col gap-1 px-4 py-3 tabular-nums">
                  <span className="flex items-baseline justify-between gap-3 text-body-sm-medium text-primary">
                    <span className="min-w-0 break-words">{row.name}</span>
                    <span className={cn("shrink-0", Number(row.profit) < 0 && "text-danger-primary")}>
                      {money(row.profit)}
                    </span>
                  </span>
                  <span className="flex flex-wrap justify-between gap-x-3 text-caption-md-regular text-tertiary">
                    <span>
                      {t("profit.earned")} {money(row.earned)} · {t("profit.cost")} {money(row.cost)}
                    </span>
                    {row.margin && (
                      <span>
                        {t("profit.margin")} {formatMargin(row.margin)}
                      </span>
                    )}
                  </span>
                  {row.hour_brought_in && (
                    <span
                      className={cn("text-caption-md-regular", isLess(row) ? "text-warning-primary" : "text-tertiary")}
                    >
                      {t("profit.hour")}: {money(row.hour_brought_in)}
                      {row.hour_agreed && ` · ${t("profit.agreed")}: ${money(row.hour_agreed)}`}
                      {isLess(row) && ` · ${t("profit.less")}`}
                    </span>
                  )}
                </li>
              ))}
            </ul>
          </section>
        </>
      )}
    </div>
  );
});
