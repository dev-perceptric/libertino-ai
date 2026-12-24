/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
// plane imports
import { Button } from "@makeplane/propel/components/button";
import { Icon } from "@makeplane/propel/components/icon";
import { DownloadOutline } from "@makeplane/propel/icons";
import { setToast } from "@plane/blocks/toast";
import { useTranslation } from "@plane/i18n";
import type { TClientPay, TInvoiceFile, TInvoiceProblem, TPortalInvoice } from "@plane/types";
// components
import { useDay, useMoney } from "@/components/budgets/helper";
import { usePdf } from "@/components/invoices/helper";
import { InvoiceDocument } from "@/components/invoices/invoice-document";
import { PayBox } from "@/components/payments/client/pay-box";
import { usePay } from "@/components/payments/client/use-pay";
// services
import type { TInvoiceSource } from "@/services/client-portal/portal-invoice.service";
// local imports
import { AskDialog } from "./ask-dialog";
import { isCovered, isToPay, PortalInvoiceBadge, portalInvoiceService, useInvoiceName } from "./invoice-row";

type Props = {
  invoice: TPortalInvoice;
  source: TInvoiceSource;
  /** Something was paid, so it reads the invoice again */
  onChange: () => void;
  /** Where another invoice opens. Not for someone with only a link to this one. */
  getInvoicePath?: (invoiceId: string) => string;
};

/** What a client has to know first: how much, and by when. */
const useHeadline = () => {
  const { t } = useTranslation();
  const formatDay = useDay();
  const formatMoney = useMoney();
  return (invoice: TPortalInvoice, pay?: TClientPay): string => {
    const { state, still_to_pay, total, currency, due_date, is_overdue } = invoice;
    if (!state) return t("portal_invoices.credit_of", { amount: formatMoney(total, currency) });
    const payments = pay?.paid.filter(({ is_refund }) => !is_refund);
    const last = payments?.at(-1);
    if (last && pay?.why_not === "paid") return t("payments.pay.paid_on", { date: formatDay(last.date) });
    if (state === "paid" || state === "credited") return t(`portal_invoices.${state}`);
    // The line below says how much, and when
    if (invoice.is_on_hold) return t("portal_invoices.on_hold");
    const amount = formatMoney(still_to_pay ?? total, currency);
    if (isCovered(invoice)) return t("portal_invoices.on_its_way", { amount });
    if (!due_date) return t("portal_invoices.to_pay", { amount });
    return t(is_overdue ? "portal_invoices.late_by" : "portal_invoices.to_pay_by", {
      amount,
      date: formatDay(due_date),
    });
  };
};

/** An invoice for its client, the same in the portal and behind the link of an email. */
export function PortalInvoiceView({ invoice, source, onChange, getInvoicePath }: Props) {
  // states
  const [isAsking, setIsAsking] = useState(false);
  // refs
  const isMarked = useRef(false);
  // hooks
  const getName = useInvoiceName();
  const getHeadline = useHeadline();
  const formatDay = useDay();
  const formatMoney = useMoney();
  const pdf = usePdf(() => portalInvoiceService.pdf(source), invoice.number);
  const { t } = useTranslation();
  // The parents hand over a new function every time they render
  const onChangeRef = useRef(onChange);
  useEffect(() => {
    onChangeRef.current = onChange;
  });
  const reload = useCallback(() => onChangeRef.current(), []);
  const { data: pay, wait, mutate: reloadPay } = usePay(source, invoice.kind === "invoice", reload);
  // derived values
  const { state, corrects_number, credit_notes, currency, can_ask } = invoice;
  const isOpen = state === "to_pay" || state === "partly_paid";
  // The team looking along isn't the client who opened it
  const isPreview = source.token === undefined && Boolean(source.preview);

  useEffect(() => {
    if (isPreview || isMarked.current) return;
    isMarked.current = true;
    const mark = async () => {
      try {
        await portalInvoiceService.markOpened(source);
      } catch {
        // The client can read it all the same. The next visit tries again
        isMarked.current = false;
      }
    };
    void mark();
  }, [isPreview, source]);

  const openFile = async ({ id }: TInvoiceFile) => {
    try {
      const { url } = await portalInvoiceService.file(source, id);
      window.location.assign(url);
    } catch (problem) {
      const { error } = (problem ?? {}) as TInvoiceProblem;
      setToast({
        type: "error",
        title: t("portal_invoices.file_failed"),
        message: error ?? t("client_portal.common.try_again"),
      });
    }
  };

  return (
    <div className="mx-auto flex w-full max-w-4xl flex-col gap-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <div className="flex min-w-0 flex-col gap-1">
          <p className="flex flex-wrap items-center gap-2 text-body-sm-regular break-words text-tertiary">
            {[getName(invoice), corrects_number && t("portal_invoices.for_invoice", { number: corrects_number })]
              .filter(Boolean)
              .join(" · ")}
            <PortalInvoiceBadge invoice={invoice} />
          </p>
          <p className="text-h4-semibold break-words text-primary">{getHeadline(invoice, pay)}</p>
        </div>
        <div className="flex shrink-0 flex-wrap gap-2">
          {can_ask && !isPreview && (
            <Button
              variant="secondary"
              size="lg"
              stretch="auto"
              label={t("portal_invoices.ask.title")}
              onClick={() => setIsAsking(true)}
            />
          )}
          <Button
            // Paying comes first when they can
            variant={isOpen ? "secondary" : "primary"}
            size="lg"
            stretch="auto"
            icon={<Icon icon={DownloadOutline} />}
            label={t("invoices.pdf.download")}
            loading={pdf.isLoading}
            onClick={() => void pdf.download()}
          />
        </div>
      </div>
      {invoice.kind === "invoice" && (
        <PayBox
          source={source}
          pay={pay}
          wait={wait}
          isPreview={isPreview}
          onRefused={() => {
            reload();
            void reloadPay();
          }}
        />
      )}
      {isToPay(invoice) && !wait && !pay?.on_its_way && (
        <p className="text-body-sm-regular text-tertiary">
          {t(pay?.can_pay ? "payments.pay.other_way" : "portal_invoices.how_to_pay")}
        </p>
      )}
      {credit_notes.length > 0 && (
        <section className="flex flex-col gap-2">
          <h2 className="text-body-sm-semibold text-tertiary">{t("portal_invoices.credit_notes")}</h2>
          <ul className="flex flex-col divide-y divide-subtle rounded-lg border border-subtle">
            {credit_notes.map((note) => (
              <li key={note.number} className="flex flex-wrap justify-between gap-x-4 px-4 py-3 text-body-sm-regular">
                <span className="text-primary">
                  {note.id && getInvoicePath ? (
                    <Link
                      href={getInvoicePath(note.id)}
                      className="rounded-xs text-accent-primary outline-none hover:underline focus-visible:ring-2 focus-visible:ring-accent-strong"
                    >
                      {note.number}
                    </Link>
                  ) : (
                    note.number
                  )}
                  <span className="text-tertiary"> · {formatDay(note.date)}</span>
                </span>
                <span className="text-primary tabular-nums">{formatMoney(note.total, currency)}</span>
              </li>
            ))}
          </ul>
        </section>
      )}
      <InvoiceDocument content={invoice.content} style={invoice.style} onOpenFile={(file) => void openFile(file)} />
      <AskDialog
        source={source}
        companyName={invoice.content.seller.name}
        isOpen={isAsking}
        onClose={() => setIsAsking(false)}
      />
    </div>
  );
}
