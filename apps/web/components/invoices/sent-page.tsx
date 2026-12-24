/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import type { ReactNode } from "react";
import Link from "next/link";
// plane imports
import { AnchorButton } from "@makeplane/propel/components/anchor-button";
import { useTranslation } from "@plane/i18n";
import type { TInvoice, TInvoiceQuestion, TInvoiceRef } from "@plane/types";
// components
import { useMoney } from "@/components/budgets/helper";
import { PaymentsCard } from "@/components/payments/payments-card";
import { RefundQuestion } from "@/components/payments/refund-question";
import { useDates } from "@/components/project-overview/helper";
import { InvoiceReminders } from "@/components/reminders/invoice-reminders";
// local imports
import { InvoiceDocument } from "./invoice-document";
import { InvoiceHistory } from "./invoice-history";
import { SentEmails } from "./sent-emails";
import { SentLink } from "./sent-link";
import { InvoiceStateBadge } from "./state-badge";
import { InvoiceTimeline } from "./timeline";

type Props = { workspaceSlug: string; invoice: TInvoice; show: (invoice: TInvoice) => void };

const HEADING = "text-body-md-semibold text-primary";

/** What was sent, exactly as the client has it, with everything that happened since. */
export function SentPage({ workspaceSlug, invoice, show }: Props) {
  const { credit_notes, credits, replaces, questions, number, currency } = invoice;
  // hooks
  const { formatAgo } = useDates();
  const formatMoney = useMoney();
  const { t } = useTranslation();

  const renderRef = ({ id, number: name }: TInvoiceRef, after?: ReactNode) => (
    <span className="flex justify-between gap-4 text-body-xs-regular text-secondary">
      <Link
        href={`/${workspaceSlug}/invoices/${id}/`}
        className="rounded-xs text-accent-primary outline-none hover:underline focus-visible:ring-2 focus-visible:ring-accent-strong"
      >
        {name}
      </Link>
      {after}
    </span>
  );

  const renderQuestion = ({ id, name, email, text, created_at }: TInvoiceQuestion) => (
    <li key={id} className="flex flex-col items-start gap-1.5">
      <p className="text-body-xs-regular break-words whitespace-pre-wrap text-primary">{text}</p>
      <p className="text-caption-md-regular break-words text-tertiary">
        {[name || email, formatAgo(created_at)].join(" · ")}
      </p>
      {email && (
        <AnchorButton
          variant="secondary"
          size="sm"
          href={`mailto:${email}?subject=${encodeURIComponent(t("invoices.sent.answer_subject", { number }))}`}
          label={t("invoices.sent.answer")}
        />
      )}
    </li>
  );

  return (
    <div className="flex flex-col gap-6">
      <RefundQuestion workspaceSlug={workspaceSlug} invoice={invoice} />
      <div className="flex flex-col gap-8 lg:flex-row-reverse lg:items-start">
        <aside aria-label={t("invoices.sent.progress")} className="flex w-full flex-col gap-7 lg:w-72 lg:shrink-0">
          <section className="flex flex-col items-start gap-4">
            <InvoiceStateBadge invoice={invoice} />
            <InvoiceTimeline invoice={invoice} />
          </section>
          <PaymentsCard workspaceSlug={workspaceSlug} invoice={invoice} />
          <InvoiceReminders workspaceSlug={workspaceSlug} invoice={invoice} />
          {questions.length > 0 && (
            <section className="flex flex-col gap-3">
              <h2 className={HEADING}>{t("invoices.sent.questions")}</h2>
              <ul className="flex flex-col gap-4">{questions.map(renderQuestion)}</ul>
            </section>
          )}
          <SentEmails workspaceSlug={workspaceSlug} invoice={invoice} show={show} />
          <SentLink workspaceSlug={workspaceSlug} invoice={invoice} show={show} />
          {(credits || replaces) && (
            <section className="flex flex-col gap-1">
              {credits && renderRef({ ...credits, number: t("invoices.list.for_invoice", { number: credits.number }) })}
              {replaces && renderRef({ ...replaces, number: t("invoices.sent.replaces", { number: replaces.number }) })}
            </section>
          )}
          {credit_notes.length > 0 && (
            <section className="flex flex-col gap-3">
              <h2 className={HEADING}>{t("invoices.sent.credit_notes")}</h2>
              <ul className="flex flex-col gap-1.5">
                {credit_notes.map((note) => (
                  <li key={note.id}>
                    {renderRef(
                      { id: note.id, number: note.number || t("invoices.draft") },
                      <span className="tabular-nums">{formatMoney(note.total, currency)}</span>
                    )}
                  </li>
                ))}
              </ul>
            </section>
          )}
          <InvoiceHistory workspaceSlug={workspaceSlug} invoiceId={invoice.id} currency={currency} />
        </aside>
        <div className="w-full max-w-4xl min-w-0 flex-1">
          <InvoiceDocument content={invoice.content} style={invoice.style} />
        </div>
      </div>
    </div>
  );
}
