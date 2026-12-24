/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useMemo } from "react";
import Link from "next/link";
// plane imports
import type { BadgeProps } from "@makeplane/propel/components/badge";
import { Badge } from "@makeplane/propel/components/badge";
import { Button } from "@makeplane/propel/components/button";
import { setToast } from "@plane/blocks/toast";
import { useTranslation } from "@plane/i18n";
import type { TPortalInvoiceListRow, TPortalInvoiceRow } from "@plane/types";
// components
import { useDay, useMoney } from "@/components/budgets/helper";
import { useStartPay } from "@/components/payments/client/use-pay";
// services
import type { TInvoiceSource } from "@/services/client-portal/portal-invoice.service";
import { PortalInvoiceService } from "@/services/client-portal/portal-invoice.service";
// local imports
import { usePortal } from "./context";

export const portalInvoiceService = new PortalInvoiceService();

const VARIANTS: Record<NonNullable<TPortalInvoiceRow["state"]>, BadgeProps["variant"]> = {
  to_pay: "info",
  partly_paid: "warning",
  paid: "success",
  credited: "neutral",
};

/** The number of an invoice, or what a credit note is called. */
export const useInvoiceName = () => {
  const { t } = useTranslation();
  return ({ kind, number }: Pick<TPortalInvoiceRow, "kind" | "number">): string =>
    kind === "invoice" ? number : t("portal_invoices.credit_note", { number });
};

type TStanding = Pick<TPortalInvoiceRow, "state" | "still_to_pay" | "on_its_way" | "is_on_hold">;

/** Whether everything that's left is on its way already. */
export const isCovered = ({ still_to_pay, on_its_way }: TStanding): boolean =>
  on_its_way !== null && Number(on_its_way) >= Number(still_to_pay);

/** Whether the client has to do something now. */
export const isToPay = (invoice: TStanding): boolean =>
  (invoice.state === "to_pay" || invoice.state === "partly_paid") && !invoice.is_on_hold && !isCovered(invoice);

export function PortalInvoiceBadge({ invoice }: { invoice: TStanding & Pick<TPortalInvoiceRow, "is_overdue"> }) {
  const { state, is_overdue, is_on_hold } = invoice;
  // hooks
  const { t } = useTranslation();
  if (is_on_hold) return <Badge variant="neutral" size="sm" label={t("portal_invoices.states.refund")} />;
  if (isCovered(invoice)) return <Badge variant="info" size="sm" label={t("portal_invoices.states.on_its_way")} />;
  if (is_overdue) return <Badge variant="danger" size="sm" label={t("portal_invoices.states.late")} />;
  // Nobody has to pay a credit note
  if (!state) return null;
  return <Badge variant={VARIANTS[state]} size="sm" label={t(`portal_invoices.states.${state}`)} />;
}

/** Straight to the payment page, for all that's left. */
function PayButton({ invoice }: { invoice: TPortalInvoiceListRow }) {
  // hooks
  const { slug } = usePortal();
  const { t } = useTranslation();
  const source = useMemo<TInvoiceSource>(() => ({ slug, invoiceId: invoice.id }), [slug, invoice.id]);
  const { isOpening, start } = useStartPay(source);

  const handlePay = async () => {
    // Nothing on this row says how many payments came before. The invoice itself looks again
    const problem = await start(0);
    if (problem) setToast({ type: "error", title: t("payments.account.failed"), message: problem });
  };

  return (
    <Button
      variant="primary"
      size="md"
      stretch="auto"
      label={t("payments.pay.short")}
      aria-label={`${t("payments.pay.short")} ${invoice.number}`}
      loading={isOpening}
      onClick={() => void handlePay()}
    />
  );
}

/** One invoice in a list, with what's still to pay. */
export function PortalInvoiceItem({ invoice }: { invoice: TPortalInvoiceListRow }) {
  const { id, date, due_date, currency, total, still_to_pay, corrects_number, company_name } = invoice;
  // hooks
  const { portal, preview, getPath } = usePortal();
  const getName = useInvoiceName();
  const formatDay = useDay();
  const formatMoney = useMoney();
  const { t } = useTranslation();
  // derived values
  const isOpen = isToPay(invoice);
  // Something is paid or credited already
  const isLess = isOpen && Number(still_to_pay) !== Number(total);
  const details = [
    formatDay(date),
    portal.companies.length > 1 && company_name,
    corrects_number && t("portal_invoices.for_invoice", { number: corrects_number }),
    isOpen && due_date && t("portal_invoices.pay_by", { date: formatDay(due_date) }),
  ];

  return (
    <li className="flex items-center">
      <Link
        href={getPath(`invoices/${id}`)}
        className="flex min-w-0 flex-1 flex-wrap items-center justify-between gap-x-4 gap-y-2 px-4 py-3 outline-none hover:bg-layer-transparent-hover focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent-strong focus-visible:outline-solid"
      >
        <span className="flex min-w-0 flex-col gap-0.5">
          <span className="text-body-sm-medium break-words text-primary">{getName(invoice)}</span>
          <span className="text-caption-md-regular break-words text-tertiary">
            {details.filter(Boolean).join(" · ")}
          </span>
        </span>
        <span className="ms-auto flex items-center gap-3">
          <PortalInvoiceBadge invoice={invoice} />
          <span className="flex flex-col items-end">
            <span className="text-body-sm-medium whitespace-nowrap text-primary tabular-nums">
              {formatMoney(total, currency)}
            </span>
            {isLess && still_to_pay && (
              <span className="text-caption-md-regular whitespace-nowrap text-tertiary tabular-nums">
                {t("portal_invoices.to_pay", { amount: formatMoney(still_to_pay, currency) })}
              </span>
            )}
          </span>
        </span>
      </Link>
      {invoice.can_pay && !preview && (
        <span className="shrink-0 pe-4">
          <PayButton invoice={invoice} />
        </span>
      )}
    </li>
  );
}

export function PortalInvoiceList({ invoices }: { invoices: TPortalInvoiceListRow[] }) {
  return (
    <ul className="flex w-full flex-col divide-y divide-subtle overflow-hidden rounded-lg border border-subtle">
      {invoices.map((invoice) => (
        <PortalInvoiceItem key={invoice.id} invoice={invoice} />
      ))}
    </ul>
  );
}
