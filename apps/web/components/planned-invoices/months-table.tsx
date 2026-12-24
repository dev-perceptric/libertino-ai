/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import type { ReactNode } from "react";
import Link from "next/link";
// plane imports
import { useTranslation } from "@plane/i18n";
import type { TRetainerInvoiceMonth, TRetainerInvoicing } from "@plane/types";
import { cn } from "@plane/utils";
// components
import { useMoney } from "@/components/budgets/helper";
import { usePeriodName } from "@/components/budgets/retainer/helper";
import { getPeriodOf } from "@/components/budgets/retainer/period-name";
import type { DataTableColumn } from "@/components/common/data-table";
import { DataTable } from "@/components/common/data-table";
// hooks
import { useElementWidth } from "@/hooks/use-element-width";
import { plannedInvoicesService } from "@/hooks/use-planned-invoices";
import { today } from "@/components/time-tracking/helper";
// local imports
import { CreditTooMuch } from "./credit-too-much";
import { MakeDraftButton } from "./make-draft-button";

/** With less room, each month gets a card. */
const TABLE_WIDTH = 720;

const AMOUNTS = ["fee", "extra", "invoiced", "open"] as const;

type Props = {
  workspaceSlug: string;
  budgetId: string;
  invoicing: Pick<TRetainerInvoicing, "months" | "every" | "currency">;
};

/** What was agreed and invoiced for each month of a retainer. The newest is first. */
export function MonthsTable({ workspaceSlug, budgetId, invoicing }: Props) {
  const { months, every, currency } = invoicing;
  // hooks
  const { ref, width = 0 } = useElementWidth();
  const { t } = useTranslation();
  const formatMoney = useMoney();
  const getPeriodName = usePeriodName();

  const getName = ({ starts_on }: TRetainerInvoiceMonth) => getPeriodName(getPeriodOf(starts_on, every), every);

  const renderAmount = (month: TRetainerInvoiceMonth, field: (typeof AMOUNTS)[number]): ReactNode => {
    const value = month[field];
    const isTooMuch = field === "open" && Number(value) < 0;
    return (
      <span
        className={cn(
          "block text-end text-body-xs-regular whitespace-nowrap text-secondary tabular-nums",
          field === "open" && Number(value) && "font-medium text-primary"
        )}
      >
        {isTooMuch
          ? t("planned_invoices.retainer.too_much", { amount: formatMoney(-Number(value), currency) })
          : formatMoney(value, currency)}
      </span>
    );
  };

  const renderInvoices = ({ invoices }: TRetainerInvoiceMonth) => (
    <span className="flex flex-wrap gap-x-2">
      {invoices.map(({ id, number }) => (
        <Link
          key={id}
          href={`/${workspaceSlug}/invoices/${id}/`}
          className="rounded-xs text-body-xs-medium text-accent-primary outline-none hover:underline focus-visible:ring-2 focus-visible:ring-accent-strong"
        >
          {number || t("invoices.state.draft")}
        </Link>
      ))}
    </span>
  );

  const renderAction = (month: TRetainerInvoiceMonth): ReactNode => {
    const hasDraft = month.invoices.some(({ state }) => state === "draft" || state === "scheduled");
    const sent = month.invoices.filter(({ state }) => state !== "draft" && state !== "scheduled");
    const last = sent.at(-1);
    // A draft first gets sent or thrown away
    if (hasDraft) return null;
    if (Number(month.open) > 0)
      return (
        <MakeDraftButton
          workspaceSlug={workspaceSlug}
          label={t("planned_invoices.retainer.make")}
          fullLabel={t("planned_invoices.retainer.make_for", { period: getName(month) })}
          make={() => plannedInvoicesService.draftPeriod(workspaceSlug, budgetId, month.period_id, today())}
        />
      );
    if (Number(month.open) < 0 && last) {
      const amount = String(-Number(month.open));
      return (
        <CreditTooMuch
          workspaceSlug={workspaceSlug}
          invoiceId={last.id}
          amount={amount}
          label={`${getName(month)}: ${t("planned_invoices.retainer.credit_it")}`}
        />
      );
    }
    return null;
  };

  const columns: DataTableColumn<TRetainerInvoiceMonth>[] = [
    {
      key: "month",
      content: t("planned_invoices.retainer.month", { every }),
      tdRender: (month) => <span className="text-body-xs-medium whitespace-nowrap text-primary">{getName(month)}</span>,
    },
    ...AMOUNTS.map((field) => ({
      key: field,
      content: t(`planned_invoices.retainer.${field}`),
      thRender: () => <span className="block w-full text-end">{t(`planned_invoices.retainer.${field}`)}</span>,
      tdRender: (month: TRetainerInvoiceMonth) => renderAmount(month, field),
    })),
    { key: "invoices", content: t("planned_invoices.retainer.title"), tdRender: renderInvoices },
    {
      key: "action",
      content: "",
      tdRender: (month) => <span className="flex justify-end">{renderAction(month)}</span>,
    },
  ];

  return (
    <div ref={ref} className="w-full">
      {width >= TABLE_WIDTH ? (
        <DataTable<TRetainerInvoiceMonth> columns={columns} data={months} keyExtractor={({ period_id }) => period_id} />
      ) : (
        <ul className="flex flex-col divide-y divide-subtle rounded-lg border border-subtle">
          {months.map((month) => (
            <li key={month.period_id} className="flex flex-col gap-2 p-3">
              <span className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-body-xs-medium text-primary">{getName(month)}</span>
                {renderInvoices(month)}
              </span>
              <dl className="flex flex-col gap-1">
                {AMOUNTS.map((field) => (
                  <div key={field} className="flex justify-between gap-3">
                    <dt className="text-body-xs-regular text-tertiary">{t(`planned_invoices.retainer.${field}`)}</dt>
                    <dd>{renderAmount(month, field)}</dd>
                  </div>
                ))}
              </dl>
              {renderAction(month)}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
