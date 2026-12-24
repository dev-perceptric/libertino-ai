/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

// plane imports
import { TickOutline } from "@makeplane/propel/icons";
import { useTranslation } from "@plane/i18n";
import type { TInvoice } from "@plane/types";
import { cn } from "@plane/utils";
// components
import { useMoney } from "@/components/budgets/helper";
import { useDates } from "@/components/project-overview/helper";

type TStep = { key: string; label: string; note: string; isDone: boolean };

/** Sent, opened, paid: how far an invoice got. */
export function InvoiceTimeline({ invoice }: { invoice: TInvoice }) {
  const { kind, state, sent_at, opened_at, still_to_pay, total, currency } = invoice;
  // hooks
  const { formatAgo } = useDates();
  const formatMoney = useMoney();
  const { t } = useTranslation();

  const getPaidNote = (): string => {
    if (state === "credited") return t("invoices.sent.credited");
    if (state === "paid") return "";
    // Partly paid, or partly credited
    if (still_to_pay && Number(still_to_pay) !== Number(total))
      return t("invoices.sent.partly_paid", { amount: formatMoney(still_to_pay, currency) });
    return t("invoices.sent.not_paid");
  };

  const steps: TStep[] = [
    { key: "sent", label: t("invoices.sent.sent"), note: sent_at ? formatAgo(sent_at) : "", isDone: Boolean(sent_at) },
    {
      key: "opened",
      label: t("invoices.sent.opened"),
      note: opened_at ? formatAgo(opened_at) : t("invoices.sent.not_opened"),
      isDone: Boolean(opened_at),
    },
    // Nobody pays a credit note
    ...(kind === "invoice"
      ? [{ key: "paid", label: t("invoices.sent.paid"), note: getPaidNote(), isDone: state === "paid" }]
      : []),
  ];

  return (
    <ol className="flex flex-col" aria-label={t("invoices.sent.progress")}>
      {steps.map(({ key, label, note, isDone }, index) => (
        <li key={key} className="relative flex gap-3 pb-4 last:pb-0">
          {index < steps.length - 1 && (
            <span aria-hidden="true" className="absolute start-[9px] top-5 bottom-0 w-px bg-layer-3" />
          )}
          <span
            aria-hidden="true"
            className={cn(
              "z-[1] flex size-[19px] shrink-0 items-center justify-center rounded-full border",
              isDone ? "border-success-strong text-success-primary" : "border-strong"
            )}
          >
            {isDone && <TickOutline className="size-3" />}
          </span>
          <span className="flex min-w-0 flex-col">
            {/* A step that's still to come has its own words */}
            {isDone && <span className="text-body-xs-medium text-primary">{label}</span>}
            {note && <span className="text-body-xs-regular text-tertiary">{note}</span>}
          </span>
        </li>
      ))}
    </ol>
  );
}
