/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

// plane imports
import { Button } from "@makeplane/propel/components/button";
import { Loader } from "@plane/blocks/skeleton";
import { useTranslation } from "@plane/i18n";
import type { TInvoiceAge } from "@plane/types";
import { cn } from "@plane/utils";
// components
import { useMoney } from "@/components/budgets/helper";
// hooks
import { useInvoiceTotals } from "@/hooks/use-who-owes";
// local imports
import { AgesBar } from "./ages-bar";

export const GROUPS = ["drafts", "open", "overdue", "paid"] as const;

type Props = {
  workspaceSlug: string;
  filters: Parameters<typeof useInvoiceTotals>[1];
  /** With it, there's also a bar with how late invoices are */
  ages?: { picked: TInvoiceAge | undefined; onPick: (age: TInvoiceAge) => void };
};

/** What's open, late and paid, for each currency. */
export function Totals({ workspaceSlug, filters, ages }: Props) {
  // hooks
  const { data, error, mutate } = useInvoiceTotals(workspaceSlug, filters);
  const { t } = useTranslation();
  const formatMoney = useMoney();
  // derived values
  const hasPeriod = Boolean(filters.from || filters.to);

  if (!data) {
    if (!error)
      return (
        <Loader>
          <Loader.Item height="88px" width="100%" />
        </Loader>
      );
    return (
      <p role="alert" className="flex flex-wrap items-center gap-2 text-body-xs-regular text-secondary">
        {t("who_owes.totals_failed")}
        <Button
          variant="secondary"
          size="sm"
          stretch="auto"
          label={t("client_portal.common.retry")}
          onClick={() => void mutate()}
        />
      </p>
    );
  }
  if (!data.currencies.length) return null;
  const hasMore = data.currencies.length > 1;

  return (
    <section aria-label={t("who_owes.totals")} className="flex flex-col gap-3">
      {data.currencies.map((totals) => (
        <div key={totals.currency} className="flex flex-col gap-4 rounded-lg border border-subtle p-4">
          {hasMore && (
            <h2 className="text-body-xs-semibold text-primary">
              {t("who_owes.totals_in", { currency: totals.currency })}
            </h2>
          )}
          <dl className="grid grid-cols-2 gap-4 sm:grid-cols-4">
            {GROUPS.map((group) => {
              const { amount, count } = totals[group];
              return (
                <div key={group} className="flex min-w-0 flex-col gap-0.5">
                  <dt className="text-caption-md-medium text-tertiary">
                    {t(group === "paid" && hasPeriod ? "who_owes.paid_period" : `who_owes.${group}`)}
                  </dt>
                  <dd className="flex flex-col">
                    <span
                      className={cn(
                        "text-h5-semibold break-words text-primary tabular-nums",
                        group === "overdue" && count > 0 && "text-danger-primary"
                      )}
                    >
                      {formatMoney(amount, totals.currency)}
                    </span>
                    <span className="text-caption-md-regular text-tertiary">{t("who_owes.count", { count })}</span>
                  </dd>
                </div>
              );
            })}
          </dl>
          {ages && <AgesBar totals={totals} {...ages} />}
        </div>
      ))}
    </section>
  );
}
