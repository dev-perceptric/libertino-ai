/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import type { ReactNode } from "react";
import Link from "next/link";
// plane imports
import { Badge } from "@makeplane/propel/components/badge";
import { Checkbox } from "@makeplane/propel/components/checkbox";
import { AttachOutline } from "@makeplane/propel/icons";
import { useTranslation } from "@plane/i18n";
import type { TExpense, TExpenseState } from "@plane/types";
import { cn } from "@plane/utils";
// components
import { useDay, useMoney } from "@/components/budgets/helper";
import type { DataTableColumn } from "@/components/common/data-table";
import { DataTable } from "@/components/common/data-table";
import { numberColumn } from "@/components/time-tracking/report-table";
// services
import { ExpenseService } from "@/services/expense.service";

const expenseService = new ExpenseService();

const STATE_VARIANTS = {
  unplaced: "warning",
  to_bill: "info",
  not_billed: "neutral",
  invoiced: "success",
} as const satisfies Record<TExpenseState, string>;

const FOCUS =
  "rounded-sm outline-none focus-visible:outline-2 focus-visible:outline-accent-strong focus-visible:outline-solid";

type Props = {
  workspaceSlug: string;
  expenses: TExpense[];
  onOpen: (expense: TExpense) => void;
  /** On the page of a budget, everything is on that budget. */
  isInBudget?: boolean;
  /** Everything is for the same client, so their name says nothing. */
  isOneClient?: boolean;
  /** Adds a checkbox to each row */
  selection?: { selected: string[]; onChange: (ids: string[]) => void };
  /** Why some stayed where they were, by id */
  problems?: Record<string, string>;
};

/** Expenses, the newest first. On a phone each one is a few lines under each other. */
export function ExpensesTable(props: Props) {
  const { workspaceSlug, expenses, onOpen, isInBudget, isOneClient, selection, problems = {} } = props;
  // hooks
  const { t } = useTranslation();
  const formatDay = useDay();
  const formatMoney = useMoney();
  // derived values
  const showsBilled = expenses.some(({ billable_amount }) => billable_amount !== undefined);

  const select = (id: string, isOn: boolean) =>
    selection?.onChange(isOn ? [...selection.selected, id] : selection.selected.filter((other) => other !== id));

  const renderCheckbox = ({ id, text }: TExpense) =>
    selection && (
      <Checkbox
        aria-label={t("budgets.time.select", { name: text })}
        checked={selection.selected.includes(id)}
        onCheckedChange={(isOn) => select(id, isOn)}
      />
    );

  const renderSelectAll = () =>
    selection && (
      <Checkbox
        aria-label={t("budgets.time.select_all")}
        checked={selection.selected.length === expenses.length}
        indeterminate={selection.selected.length > 0 && selection.selected.length < expenses.length}
        onCheckedChange={(isOn) => selection.onChange(isOn ? expenses.map(({ id }) => id) : [])}
      />
    );

  const renderName = (expense: TExpense, className?: string) => (
    <button
      type="button"
      aria-label={t("expenses.list.open", { name: expense.text })}
      className={cn("min-w-0 text-start text-primary hover:underline", FOCUS, className)}
      onClick={() => onOpen(expense)}
    >
      {expense.text}
    </button>
  );

  const renderProblem = ({ id }: TExpense) =>
    problems[id] && (
      <span className="text-caption-md-regular whitespace-normal text-danger-primary">{problems[id]}</span>
    );

  const renderState = ({ state }: TExpense) => (
    <Badge variant={STATE_VARIANTS[state]} size="sm" label={t(`expenses.state.${state}`)} />
  );

  const renderReceipt = (expense: TExpense) =>
    expense.has_receipt && (
      <a
        href={expenseService.receiptUrl(workspaceSlug, expense.id)}
        target="_blank"
        rel="noopener noreferrer"
        title={t("expenses.receipt.open")}
        aria-label={`${t("expenses.receipt.open")}: ${expense.text}`}
        className={cn(
          "inline-flex size-6 shrink-0 items-center justify-center text-tertiary hover:text-primary",
          FOCUS
        )}
      >
        <AttachOutline aria-hidden="true" className="size-4" />
      </a>
    );

  /** With what counts under it, when that's another number: without tax, and in the currency of the budget. */
  const renderAmount = ({ amount, tax, currency, net_amount, budget }: TExpense): ReactNode => {
    const net = formatMoney(net_amount, budget?.currency ?? currency);
    const hasTax = Number(tax) > 0;
    return (
      <span className="flex flex-col items-end whitespace-nowrap">
        <span className="text-primary">{formatMoney(amount, currency)}</span>
        {(hasTax || (budget && budget.currency !== currency)) && (
          <span className="text-caption-md-regular text-tertiary">
            {hasTax ? t("expenses.list.net", { amount: net }) : net}
          </span>
        )}
      </span>
    );
  };

  const getBilled = ({ payer, budget, billable_amount: billed }: TExpense) =>
    payer === "client" && budget && billed !== undefined ? formatMoney(billed, budget.currency) : undefined;

  const columns: DataTableColumn<TExpense>[] = [
    ...(selection ? [{ key: "select", content: "", thRender: renderSelectAll, tdRender: renderCheckbox }] : []),
    {
      key: "date",
      content: t("expenses.fields.date"),
      tdRender: ({ date }) => (
        <span className="text-body-xs-regular whitespace-nowrap text-secondary">{formatDay(date, true)}</span>
      ),
    },
    {
      key: "what",
      content: t("expenses.list.what"),
      tdRender: (expense) => (
        <span className="flex max-w-50 min-w-44 flex-col items-start 2xl:max-w-64">
          <span className="flex max-w-full items-center gap-1">
            {renderName(expense, "truncate text-body-xs-medium")}
            {renderReceipt(expense)}
          </span>
          <span className="max-w-full truncate text-caption-md-regular text-tertiary">
            {[expense.number, expense.vendor].filter(Boolean).join(" · ")}
          </span>
          {renderProblem(expense)}
        </span>
      ),
    },
    {
      key: "place",
      content: t(isInBudget ? "budgets.entry.line" : "budgets.list.name"),
      tdRender: ({ budget, line, client }) =>
        isInBudget ? (
          <span className="block max-w-36 truncate text-body-xs-regular text-secondary 2xl:max-w-48">
            {line?.name ?? t("expenses.lines.none")}
          </span>
        ) : (
          <span className="flex max-w-36 flex-col 2xl:max-w-48">
            {budget?.can_open ? (
              <Link
                href={`/${workspaceSlug}/budgets/${budget.id}/?tab=expenses`}
                className="truncate text-body-xs-regular text-secondary hover:underline"
              >
                {budget.name}
              </Link>
            ) : (
              <span className="truncate text-body-xs-regular text-secondary">{budget?.name ?? "–"}</span>
            )}
            <span className="truncate text-caption-md-regular text-tertiary">
              {[!isOneClient && client?.name, line?.name].filter(Boolean).join(" · ")}
            </span>
          </span>
        ),
    },
    {
      key: "person",
      content: t("expenses.list.person"),
      tdRender: ({ person }) => (
        <span className="block max-w-28 truncate text-body-xs-regular text-secondary 2xl:max-w-40">
          {person?.name ?? "–"}
        </span>
      ),
    },
    numberColumn<TExpense>("amount", t("expenses.list.amount"), renderAmount),
    ...(showsBilled
      ? [numberColumn<TExpense>("billed", t("expenses.list.billed"), (expense) => getBilled(expense) ?? "–")]
      : []),
    { key: "state", content: t("budgets.list.state"), tdRender: renderState },
  ];

  return (
    <>
      <div className="max-sm:hidden">
        <DataTable<TExpense> columns={columns} data={expenses} keyExtractor={({ id }) => id} />
      </div>
      <div className="flex flex-col gap-2 sm:hidden">
        {selection && (
          <span className="flex items-center gap-2 px-3 text-body-xs-regular text-secondary">
            {renderSelectAll()}
            <span aria-hidden="true">{t("budgets.time.select_all")}</span>
          </span>
        )}
        <ul className="flex flex-col divide-y divide-subtle rounded-lg border border-subtle">
          {expenses.map((expense) => (
            <li key={expense.id} className="flex items-start gap-3 px-3 py-3">
              {selection && <span className="pt-0.5">{renderCheckbox(expense)}</span>}
              <div className="flex min-w-0 flex-1 flex-col gap-1">
                <span className="flex items-start justify-between gap-3 text-body-sm-medium">
                  {renderName(expense, "min-h-6 break-words")}
                  <span className="shrink-0 tabular-nums">{renderAmount(expense)}</span>
                </span>
                <span className="text-caption-md-regular break-words text-tertiary">
                  {[
                    formatDay(expense.date, true),
                    expense.vendor,
                    isInBudget ? expense.line?.name : (expense.budget?.name ?? expense.client?.name),
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </span>
                <span className="flex flex-wrap items-center gap-2">
                  {renderState(expense)}
                  {getBilled(expense) && (
                    <span className="text-caption-md-regular text-tertiary tabular-nums">
                      {t("expenses.list.billed")}: {getBilled(expense)}
                    </span>
                  )}
                  {renderReceipt(expense)}
                </span>
                {renderProblem(expense)}
              </div>
            </li>
          ))}
        </ul>
      </div>
    </>
  );
}
