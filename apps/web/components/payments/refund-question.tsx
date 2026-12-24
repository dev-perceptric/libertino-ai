/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useState } from "react";
// plane imports
import { Button } from "@makeplane/propel/components/button";
import { setToast } from "@plane/blocks/toast";
import { useTranslation } from "@plane/i18n";
import type { TInvoice, TInvoicePayments, TRefundQuestion } from "@plane/types";
// components
import { useDay, useMoney } from "@/components/budgets/helper";
import { CreditDialog } from "@/components/invoices/credit-dialog";
import { useShowProblem } from "@/components/invoices/helper";
import { today } from "@/components/time-tracking/helper";
// hooks
import { useAppRouter } from "@/hooks/use-app-router";
import { paymentsService, useInvoicePayments } from "@/hooks/use-payments";

type TAnswer = "credit" | "to_pay";

type Props = {
  workspaceSlug: string;
  invoice: TInvoice;
  payments: TInvoicePayments;
  question: TRefundQuestion;
  show: (payments: TInvoicePayments) => void;
};

function Question({ workspaceSlug, invoice, payments, question, show }: Props) {
  const { currency } = payments;
  const { payment_id, amount, credit, left_after_credit, left_after_to_pay, is_dispute } = question;
  // states
  const [saving, setSaving] = useState<TAnswer | undefined>();
  const [isCrediting, setIsCrediting] = useState(false);
  // router
  const router = useAppRouter();
  // hooks
  const { t } = useTranslation();
  const formatMoney = useMoney();
  const formatDay = useDay();
  const showProblem = useShowProblem();
  // derived values
  const client = invoice.client_name;
  const date = payments.payments.find(({ id }) => id === payment_id)?.date;
  const hasCredit = Number(credit) > 0;
  const about = { amount: formatMoney(amount, currency), client, date: date ? formatDay(date) : "" };

  const answer = async (value: TAnswer) => {
    setSaving(value);
    try {
      show(await paymentsService.answer(workspaceSlug, invoice.id, payment_id, value, today()));
      setToast({ type: "success", title: t("payments.question.answered") });
    } catch (problem) {
      showProblem(problem);
    }
    setSaving(undefined);
  };

  const getCreditHint = () => {
    if (!hasCredit) return t("payments.question.credit_none", { client });
    return Number(left_after_credit)
      ? t("payments.question.credit_left", { amount: formatMoney(left_after_credit, currency) })
      : t("payments.question.credit_done");
  };

  return (
    <section
      aria-labelledby={`question-${payment_id}`}
      className="flex flex-col gap-4 rounded-lg border border-warning-strong bg-warning-subtle p-4"
    >
      <h2 id={`question-${payment_id}`} className="text-body-md-semibold text-primary">
        {t(is_dispute ? "payments.question.title_dispute" : "payments.question.title", about)}
      </h2>
      <ul className="grid gap-4 sm:grid-cols-2">
        <li className="flex flex-col items-start gap-1.5">
          <Button
            variant="secondary"
            size="lg"
            stretch="auto"
            label={t(hasCredit ? "payments.question.credit" : "payments.question.credit_action")}
            loading={saving === "credit"}
            disabled={saving === "to_pay"}
            onClick={() => (hasCredit ? void answer("credit") : setIsCrediting(true))}
          />
          <p className="text-body-xs-regular text-secondary">{getCreditHint()}</p>
        </li>
        <li className="flex flex-col items-start gap-1.5">
          <Button
            variant="secondary"
            size="lg"
            stretch="auto"
            label={t("payments.question.to_pay")}
            loading={saving === "to_pay"}
            disabled={saving === "credit"}
            onClick={() => void answer("to_pay")}
          />
          <p className="text-body-xs-regular text-secondary">
            {t("payments.question.to_pay_hint", { amount: formatMoney(left_after_to_pay, currency) })}
          </p>
        </li>
      </ul>
      <CreditDialog
        workspaceSlug={workspaceSlug}
        invoice={invoice}
        amount={amount}
        isOpen={isCrediting}
        onMade={(id) => router.push(`/${workspaceSlug}/invoices/${id}/`)}
        onClose={() => setIsCrediting(false)}
      />
    </section>
  );
}

/** Money went back and nobody said why. Until someone does, there are no reminders. */
export function RefundQuestion({ workspaceSlug, invoice }: { workspaceSlug: string; invoice: TInvoice }) {
  // hooks
  const { data: payments, show } = useInvoicePayments(workspaceSlug, invoice);
  if (!payments?.question) return null;
  return (
    <Question
      key={payments.question.payment_id}
      workspaceSlug={workspaceSlug}
      invoice={invoice}
      payments={payments}
      question={payments.question}
      show={show}
    />
  );
}
