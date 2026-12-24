/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

// plane imports
import { Collapsible } from "@makeplane/propel/components/collapsible";
import { useTranslation } from "@plane/i18n";
import type { TActivityValue, TInvoiceGroup } from "@plane/types";
// components
import { useMoney } from "@/components/budgets/helper";
import { RecordActivityList } from "@/components/record-activity/record-activity-list";
// local imports
import { usePercent } from "./helper";

export const INVOICE_RECORD = "invoice";

type Props = { workspaceSlug: string; invoiceId: string; currency: string };

/** Who did what with an invoice. */
export function InvoiceHistory({ workspaceSlug, invoiceId, currency }: Props) {
  // hooks
  const { t } = useTranslation();
  const formatMoney = useMoney();
  const formatPercent = usePercent();
  // derived values
  const labels: Record<string, string> = {
    owner: t("invoices.history.owner"),
    date: t("invoices.history.date"),
    due_date: t("invoices.history.due_date"),
    reference: t("invoices.history.reference"),
    po_number: t("invoices.history.po_number"),
    note: t("invoices.history.note"),
    shows_hours: t("invoices.history.shows_hours"),
    discount: t("invoices.history.discount"),
    file: t("invoices.history.file"),
    group_by: t("invoices.history.group_by"),
    line_added: t("invoices.history.line_added"),
    line_removed: t("invoices.history.line_removed"),
    line_text: t("invoices.history.line_text"),
    line_quantity: t("invoices.history.line_quantity"),
    line_price: t("invoices.history.line_price"),
    line_amount: t("invoices.history.line_amount"),
    line_discount: t("invoices.history.line_discount"),
    line_tax_rate: t("invoices.history.line_tax_rate"),
    link: t("invoices.history.link"),
    number: t("invoices.history.number"),
    send_on: t("invoices.history.send_on"),
    credit_note: t("invoices.history.credit_note"),
    uses_credit: t("payments.draft.credit"),
    amount: t("payments.history.amount"),
    refund_answer: t("payments.history.refund_answer"),
    reminders_paused: t("payments.history.reminders_paused"),
  };
  const answers: Record<string, string> = {
    credit: t("payments.card.answers.credit"),
    to_pay: t("payments.card.answers.to_pay"),
  };
  const pauses: Record<string, string> = {
    person: t("payments.history.paused_by.person"),
    refund: t("payments.history.paused_by.refund"),
    dispute: t("payments.history.paused_by.dispute"),
  };
  const groups: Record<TInvoiceGroup, string> = {
    line: t("invoices.group.line"),
    work_item: t("invoices.group.work_item"),
    person: t("invoices.group.person"),
    week: t("invoices.group.week"),
    total: t("invoices.group.total"),
  };

  const formatNumber = (format: (value: string) => string) => (value: TActivityValue) =>
    typeof value === "string" || typeof value === "number" ? format(String(value)) : undefined;
  const formats: Record<string, (value: TActivityValue) => string | undefined> = {
    line_price: formatNumber((value) => formatMoney(value, currency)),
    line_amount: formatNumber((value) => formatMoney(value, currency)),
    line_discount: formatNumber(formatPercent),
    discount: formatNumber(formatPercent),
    group_by: (value) => groups[value as TInvoiceGroup],
    amount: formatNumber((value) => formatMoney(value, currency)),
    refund_answer: (value) => answers[String(value)],
    reminders_paused: (value) => pauses[String(value)],
  };

  return (
    <Collapsible trigger={t("invoices.sent.history")}>
      <RecordActivityList
        workspaceSlug={workspaceSlug}
        recordType={INVOICE_RECORD}
        recordId={invoiceId}
        fieldLabel={(field) => labels[field] ?? field}
        formatValue={(field, value) => formats[field]?.(value)}
      />
    </Collapsible>
  );
}
