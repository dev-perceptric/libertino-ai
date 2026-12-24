/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useState } from "react";
// plane imports
import { Button } from "@makeplane/propel/components/button";
import { Icon } from "@makeplane/propel/components/icon";
import { IconButton } from "@makeplane/propel/components/icon-button";
import { Menu, MenuContent, MenuItem, MenuTrigger } from "@makeplane/propel/components/menu";
import { MoreHorizontalOutline } from "@makeplane/propel/icons";
import { ConfirmDialog } from "@plane/blocks/dialog";
import { useTranslation } from "@plane/i18n";
import type { TInvoice, TInvoicePayment, TInvoicePayments } from "@plane/types";
import { cn } from "@plane/utils";
// components
import { useDay, useMoney } from "@/components/budgets/helper";
import { PortalListLoader, PortalLoadError } from "@/components/client-portal/portal/load-states";
import { useShowProblem } from "@/components/invoices/helper";
import { today } from "@/components/time-tracking/helper";
// hooks
import { paymentsService, useInvoicePayments } from "@/hooks/use-payments";
// local imports
import { RecordDialog } from "./record-dialog";

type Props = { workspaceSlug: string; invoice: TInvoice };

/** What a row is, in words. */
const usePaymentName = (clientName: string, currency: string) => {
  const { t } = useTranslation();
  const formatMoney = useMoney();

  return ({ kind, how, state, amount, is_dispute, is_promised }: TInvoicePayment): string => {
    if (kind === "moved_to_credit") return t("payments.card.kinds.moved_to_credit", { client: clientName });
    if (kind === "written_off" || kind === "credit_used") return t(`payments.card.kinds.${kind}`);
    if (kind === "refund") {
      if (is_promised) return t("payments.card.kinds.promised", { amount: formatMoney(amount, currency) });
      const name = is_dispute ? "dispute" : "refund";
      return t(`payments.card.kinds.${state === "done" ? name : (`${name}_${state}` as const)}`);
    }
    if (how === "bank_debit") return t(`payments.card.kinds.${state === "done" ? how : (`bank_${state}` as const)}`);
    return t(`payments.card.kinds.${how || "other"}`);
  };
};

/** What came in, what's left, and the button to type a payment. */
export function PaymentsCard({ workspaceSlug, invoice }: Props) {
  // states
  const [isRecording, setIsRecording] = useState(false);
  const [changing, setChanging] = useState<TInvoicePayment | undefined>();
  const [removing, setRemoving] = useState<TInvoicePayment | undefined>();
  const [isBusy, setIsBusy] = useState(false);
  // hooks
  const { data, error, mutate, show } = useInvoicePayments(workspaceSlug, invoice);
  const { t } = useTranslation();
  const formatMoney = useMoney();
  const formatDay = useDay();
  const showProblem = useShowProblem();
  const getName = usePaymentName(invoice.client_name, invoice.currency);
  if (invoice.kind !== "invoice") return null;

  const run = async (change: () => Promise<TInvoicePayments>): Promise<void> => {
    setIsBusy(true);
    try {
      show(await change());
      setRemoving(undefined);
    } catch (problem) {
      showProblem(problem);
    }
    setIsBusy(false);
  };

  const renderMenu = (payment: TInvoicePayment) => {
    const { answer, can_change, stripe_url } = payment;
    const canAnswer = data?.can_record && payment.can_answer;
    const other = answer === "credit" ? "to_pay" : "credit";
    if (!can_change && !stripe_url && !canAnswer) return null;
    return (
      <Menu>
        <MenuTrigger
          render={
            <IconButton
              variant="ghost"
              size="sm"
              aria-label={t("payments.card.more", { name: getName(payment) })}
              icon={<Icon icon={MoreHorizontalOutline} />}
            />
          }
        />
        <MenuContent side="bottom" align="end">
          {can_change && <MenuItem label={t("payments.card.change")} onClick={() => setChanging(payment)} />}
          {canAnswer && (
            <MenuItem
              label={t(`payments.card.answers.${other}`)}
              onClick={() =>
                void run(() => paymentsService.answer(workspaceSlug, invoice.id, payment.id, other, today()))
              }
            />
          )}
          {stripe_url && (
            <MenuItem
              label={t("payments.card.open_stripe")}
              onClick={() => window.open(stripe_url, "_blank", "noopener,noreferrer")}
            />
          )}
          {can_change && (
            <MenuItem variant="danger" label={t("payments.card.remove")} onClick={() => setRemoving(payment)} />
          )}
        </MenuContent>
      </Menu>
    );
  };

  const renderPayment = (payment: TInvoicePayment) => {
    const { id, kind, amount, date, state, note, typed_by, answer, is_promised } = payment;
    const isBack = kind === "refund" || kind === "moved_to_credit";
    return (
      <li key={id} className="flex items-start gap-2 py-2.5">
        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="text-body-xs-medium break-words text-primary">{getName(payment)}</span>
          <span className="text-caption-md-regular break-words text-tertiary">
            {[formatDay(date), typed_by && t("payments.card.by", { name: typed_by })].filter(Boolean).join(" · ")}
          </span>
          {answer && !is_promised && kind === "refund" && (
            <span className="text-caption-md-regular text-tertiary">{t(`payments.card.answers.${answer}`)}</span>
          )}
          {note && <span className="text-caption-md-regular break-words text-secondary">{note}</span>}
        </div>
        <span
          className={cn("py-0.5 text-body-xs-medium text-primary tabular-nums", {
            // What didn't arrive doesn't count
            "text-tertiary line-through": state === "failed",
            "text-tertiary": state === "waiting" || is_promised,
          })}
        >
          {formatMoney(isBack ? `-${amount}` : amount, invoice.currency)}
        </span>
        {renderMenu(payment)}
      </li>
    );
  };

  const renderContent = () => {
    if (!data) return error ? <PortalLoadError onRetry={() => void mutate()} /> : <PortalListLoader />;
    const { left, currency, can_record, client_credit, online, payments, state } = data;
    const isOpen = Number(left) > 0;
    const credit = Math.min(Number(client_credit ?? 0), Number(left));
    return (
      <>
        <p aria-live="polite" className="text-h5-semibold break-words text-primary tabular-nums">
          {isOpen ? t("payments.card.left", { amount: formatMoney(left, currency) }) : t("payments.card.nothing_left")}
        </p>
        {payments.length > 0 ? (
          <ul className="flex flex-col divide-y divide-subtle border-y border-subtle">{payments.map(renderPayment)}</ul>
        ) : (
          state !== "credited" && <p className="text-body-xs-regular text-tertiary">{t("payments.card.empty")}</p>
        )}
        {online.is_open && <p className="text-body-xs-regular text-secondary">{t("payments.card.page_open")}</p>}
        {can_record && (
          <div className="flex flex-col items-stretch gap-2">
            {(isOpen || payments.some(({ kind }) => kind === "payment")) && (
              <Button
                variant={isOpen ? "primary" : "secondary"}
                size="lg"
                stretch="full"
                label={t(isOpen ? "payments.card.record" : "payments.card.record_other")}
                onClick={() => setIsRecording(true)}
              />
            )}
            {credit > 0 && (
              <Button
                variant="secondary"
                size="lg"
                stretch="full"
                label={t("payments.card.use_credit", { amount: formatMoney(credit, currency) })}
                loading={isBusy && !removing}
                onClick={() =>
                  void run(() => paymentsService.payWithCredit(workspaceSlug, invoice.id, String(credit), today()))
                }
              />
            )}
          </div>
        )}
        <RecordDialog
          workspaceSlug={workspaceSlug}
          invoice={invoice}
          payments={data}
          payment={changing}
          isOpen={isRecording || Boolean(changing)}
          onSaved={show}
          onClose={() => {
            setIsRecording(false);
            setChanging(undefined);
          }}
        />
        <ConfirmDialog
          isOpen={Boolean(removing)}
          title={t("payments.card.remove_title")}
          content={
            // A refund without a way is what a credit note promised, and nobody said yet that it went out
            removing && (removing.is_promised || (removing.kind === "refund" && !removing.how))
              ? t("payments.card.remove_promised", {
                  amount: formatMoney(removing.amount, currency),
                  client: invoice.client_name,
                })
              : t("payments.card.remove_description")
          }
          primaryButtonText={{ loading: t("client_portal.common.removing"), default: t("payments.card.remove") }}
          secondaryButtonText={t("client_portal.common.cancel")}
          isSubmitting={isBusy}
          handleClose={() => setRemoving(undefined)}
          handleSubmit={async () => {
            if (removing) await run(() => paymentsService.remove(workspaceSlug, invoice.id, removing.id, today()));
          }}
        />
      </>
    );
  };

  return (
    <section aria-labelledby="payments" className="flex flex-col gap-3">
      <h2 id="payments" className="text-body-md-semibold text-primary">
        {t("payments.card.title")}
      </h2>
      {renderContent()}
    </section>
  );
}
