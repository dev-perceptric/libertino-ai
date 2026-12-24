/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useState } from "react";
// plane imports
import { Button } from "@makeplane/propel/components/button";
import { useTranslation } from "@plane/i18n";
import type { TBudgetDetail, TInvoice, TRetainerInvoicing } from "@plane/types";
// components
import { useDay, useMoney } from "@/components/budgets/helper";
import { PortalListLoader, PortalLoadError } from "@/components/client-portal/portal/load-states";
import { MissingList } from "@/components/invoices/draft-notes";
// hooks
import { useRetainerInvoicing } from "@/hooks/use-planned-invoices";
// local imports
import { InvoicingDialog } from "./invoicing-dialog";
import { MonthsTable } from "./months-table";

type Props = {
  workspaceSlug: string;
  budget: Pick<TBudgetDetail, "id" | "name" | "starts_on">;
  canEdit: boolean;
};

/** When the next invoice of a retainer comes, and what's invoiced for each month. */
export function InvoicingCard({ workspaceSlug, budget, canEdit }: Props) {
  // states
  const [isOpen, setIsOpen] = useState(false);
  // hooks
  const { data: invoicing, error, mutate } = useRetainerInvoicing(workspaceSlug, budget.id);
  const { t } = useTranslation();
  const formatDay = useDay();
  const formatMoney = useMoney();
  if (!invoicing) return error ? <PortalLoadError onRetry={() => void mutate()} /> : <PortalListLoader />;
  // derived values
  const { bills_at, bills_as, next, currency, months, problems } = invoicing;

  const getTitle = (): string => {
    if (!bills_at) return t("planned_invoices.retainer.by_hand");
    if (!next) return t("planned_invoices.retainer.nothing_next");
    const values = { date: formatDay(next.on), amount: formatMoney(next.amount, currency) };
    if (!next.is_estimate) return t("planned_invoices.retainer.next", values);
    return Number(next.extra)
      ? t("planned_invoices.retainer.next_extra", { ...values, extra: formatMoney(next.extra, currency) })
      : t("planned_invoices.retainer.next_about", values);
  };

  const renderProblems = ({ problems: found }: TRetainerInvoicing) => {
    // The server names these like the ones of an invoice
    const missing = found.filter(({ key }) => key !== "first_by_hand") as TInvoice["missing"];
    return (
      <div className="flex flex-col gap-1">
        <p className="text-body-xs-regular text-secondary">{t("planned_invoices.retainer.cant_send")}</p>
        {missing.length < found.length && (
          <p className="text-body-xs-regular text-secondary">{t("planned_invoices.retainer.first_by_hand")}</p>
        )}
        {missing.length > 0 && <MissingList workspaceSlug={workspaceSlug} missing={missing} />}
      </div>
    );
  };

  return (
    <section className="flex w-full flex-col gap-6">
      <div className="flex flex-wrap items-start justify-between gap-3 rounded-lg border border-subtle p-4">
        <div className="flex min-w-0 flex-col gap-1">
          <h2 className="text-body-sm-semibold text-primary">{getTitle()}</h2>
          {bills_at && (
            <p className="text-body-xs-regular text-tertiary">
              {t(bills_as === "send" ? "planned_invoices.retainer.as_send" : "planned_invoices.retainer.as_draft")}
            </p>
          )}
          {bills_at && next?.waits_until && (
            <p className="text-body-xs-regular text-secondary">
              {t("planned_invoices.retainer.waits", { date: formatDay(next.waits_until) })}
            </p>
          )}
          {bills_at && bills_as === "send" && problems.length > 0 && renderProblems(invoicing)}
        </div>
        {canEdit && (
          <Button
            variant="secondary"
            size="md"
            stretch="auto"
            label={t(bills_at ? "planned_invoices.retainer.change" : "planned_invoices.retainer.set_up")}
            onClick={() => setIsOpen(true)}
          />
        )}
      </div>
      {months.length > 0 && (
        <div className="flex flex-col gap-3">
          <h2 className="text-body-md-semibold text-primary">{t("planned_invoices.retainer.months")}</h2>
          <MonthsTable workspaceSlug={workspaceSlug} budgetId={budget.id} invoicing={invoicing} />
        </div>
      )}
      <InvoicingDialog
        workspaceSlug={workspaceSlug}
        budget={budget}
        invoicing={invoicing}
        isOpen={isOpen}
        onSaved={(saved) => void mutate(saved, { revalidate: false })}
        onClose={() => setIsOpen(false)}
      />
    </section>
  );
}
