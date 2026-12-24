/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import Link from "next/link";
// plane imports
import type { BadgeProps } from "@makeplane/propel/components/badge";
import { Badge } from "@makeplane/propel/components/badge";
import { useTranslation } from "@plane/i18n";
import type { TPortalInvoiceRow } from "@plane/types";
// components
import { useDay, useMoney } from "@/components/budgets/helper";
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

export function PortalInvoiceBadge({ invoice }: { invoice: Pick<TPortalInvoiceRow, "state" | "is_overdue"> }) {
  const { state, is_overdue } = invoice;
  // hooks
  const { t } = useTranslation();
  if (is_overdue) return <Badge variant="danger" size="sm" label={t("portal_invoices.states.late")} />;
  // Nobody has to pay a credit note
  if (!state) return null;
  return <Badge variant={VARIANTS[state]} size="sm" label={t(`portal_invoices.states.${state}`)} />;
}

/** One invoice in a list, with what's still to pay. */
export function PortalInvoiceItem({ invoice }: { invoice: TPortalInvoiceRow }) {
  const { id, date, due_date, currency, total, still_to_pay, state, corrects_number, company_name } = invoice;
  // hooks
  const { portal, getPath } = usePortal();
  const getName = useInvoiceName();
  const formatDay = useDay();
  const formatMoney = useMoney();
  const { t } = useTranslation();
  // derived values
  const isOpen = state === "to_pay" || state === "partly_paid";
  // Something is paid or credited already
  const isLess = isOpen && Number(still_to_pay) !== Number(total);
  const details = [
    formatDay(date),
    portal.companies.length > 1 && company_name,
    corrects_number && t("portal_invoices.for_invoice", { number: corrects_number }),
    isOpen && due_date && t("portal_invoices.pay_by", { date: formatDay(due_date) }),
  ];

  return (
    <li>
      <Link
        href={getPath(`invoices/${id}`)}
        className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 px-4 py-3 outline-none hover:bg-layer-transparent-hover focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent-strong focus-visible:outline-solid"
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
    </li>
  );
}

export function PortalInvoiceList({ invoices }: { invoices: TPortalInvoiceRow[] }) {
  return (
    <ul className="flex w-full flex-col divide-y divide-subtle overflow-hidden rounded-lg border border-subtle">
      {invoices.map((invoice) => (
        <PortalInvoiceItem key={invoice.id} invoice={invoice} />
      ))}
    </ul>
  );
}
