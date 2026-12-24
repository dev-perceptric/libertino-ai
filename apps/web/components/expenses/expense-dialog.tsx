/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useState } from "react";
// plane imports
import { Button } from "@makeplane/propel/components/button";
import {
  Dialog,
  DialogActions,
  DialogBody,
  DialogContent,
  DialogHeader,
  DialogHeading,
  DialogMain,
  DialogTitle,
} from "@makeplane/propel/components/dialog";
import { useTranslation } from "@plane/i18n";
import type { TExpense } from "@plane/types";
// components
import { useDay, useMoney } from "@/components/budgets/helper";
// services
import { ExpenseService } from "@/services/expense.service";
// local imports
import { ExpenseForm } from "./expense-form";
import type { TPlace } from "./place-select";
import { ReceiptField } from "./receipt-field";

const expenseService = new ExpenseService();

/** An expense that can't change anymore, with the reason. */
function ExpenseFacts(props: { workspaceSlug: string; expense: TExpense; onClose: () => void }) {
  const { workspaceSlug, expense, onClose } = props;
  // hooks
  const { t } = useTranslation();
  const formatMoney = useMoney();
  const formatDay = useDay();
  // derived values
  const { budget, currency, billable_amount: billed } = expense;
  const facts = [
    { label: t("expenses.list.number"), value: expense.number },
    { label: t("expenses.fields.vendor"), value: expense.vendor },
    { label: t("expenses.fields.date"), value: formatDay(expense.date) },
    { label: t("expenses.fields.amount"), value: formatMoney(expense.amount, currency) },
    { label: t("expenses.fields.tax"), value: Number(expense.tax) ? formatMoney(expense.tax, currency) : "" },
    { label: t("budgets.list.name"), value: budget?.name },
    { label: t("budgets.entry.line"), value: expense.line?.name },
    { label: t("budgets.edit.client"), value: expense.client?.name },
    { label: t("expenses.payer.label"), value: t(`expenses.payer.${expense.payer}`) },
    {
      label: t("expenses.list.billed"),
      value: budget && billed && Number(billed) ? formatMoney(billed, budget.currency) : "",
    },
    { label: t("expenses.fields.person"), value: expense.person?.name },
  ].filter(({ value }) => value);

  return (
    <>
      <DialogMain>
        <DialogHeader>
          <DialogHeading>
            <DialogTitle>{expense.text}</DialogTitle>
          </DialogHeading>
        </DialogHeader>
        <DialogBody tabIndex={0}>
          <div className="flex flex-col gap-5">
            <p className="text-body-sm-regular text-secondary">
              {t(expense.state === "invoiced" ? "expenses.locked.invoiced" : "expenses.locked.finished")}
            </p>
            <dl className="grid grid-cols-[minmax(0,2fr)_minmax(0,3fr)] gap-x-4 gap-y-2.5 text-body-sm-regular">
              {facts.map(({ label, value }) => (
                <div key={label} className="contents">
                  <dt className="text-tertiary">{label}</dt>
                  <dd className="break-words text-primary tabular-nums">{value}</dd>
                </div>
              ))}
            </dl>
            <ReceiptField
              file={null}
              savedUrl={expense.has_receipt ? expenseService.receiptUrl(workspaceSlug, expense.id) : undefined}
            />
          </div>
        </DialogBody>
      </DialogMain>
      <DialogActions>
        <Button variant="secondary" size="md" stretch="auto" label={t("dashboards.done")} onClick={onClose} />
      </DialogActions>
    </>
  );
}

/** What's open: an expense, or the form for a new one. */
export type TOpenExpense = { expense?: TExpense; place?: Partial<TPlace> };

type Props = {
  workspaceSlug: string;
  /** Nothing keeps it closed. */
  open: TOpenExpense | undefined;
  onClose: () => void;
};

/** Adds an expense or changes one. */
export function ExpenseDialog(props: Props) {
  const { workspaceSlug, open, onClose } = props;
  // What's on screen while it closes
  const [shown, setShown] = useState(open);
  if (open && open !== shown) setShown(open);
  // derived values
  const { expense, place } = shown ?? {};
  const isLocked = Boolean(expense && !expense.can_edit);

  return (
    <Dialog
      open={Boolean(open)}
      onOpenChange={(isOpen) => {
        if (!isOpen) onClose();
      }}
    >
      <DialogContent size="sm">
        {isLocked && expense ? (
          <ExpenseFacts workspaceSlug={workspaceSlug} expense={expense} onClose={onClose} />
        ) : (
          <ExpenseForm
            key={expense?.id ?? "new"}
            workspaceSlug={workspaceSlug}
            expense={expense}
            place={place}
            onClose={onClose}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}
