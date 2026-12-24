/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useState } from "react";
// plane imports
import { InputField } from "@makeplane/propel/components/input-field";
import { RadioGroupField, RadioGroupFieldOption } from "@makeplane/propel/components/radio-group-field";
import { SelectField } from "@makeplane/propel/components/select-field";
import { setToast } from "@plane/blocks/toast";
import { useTranslation } from "@plane/i18n";
import type { TBillsAt, TBudgetDetail, TRetainerInvoicing } from "@plane/types";
// components
import { usePeriodName } from "@/components/budgets/retainer/helper";
import { getPeriodOf, getPeriodsFrom } from "@/components/budgets/retainer/period-name";
import { DialogForm, FormDialog } from "@/components/invoices/form-dialog";
import { today } from "@/components/time-tracking/helper";
// hooks
import { useInvoiceAccess } from "@/hooks/use-invoices";
import { plannedInvoicesService } from "@/hooks/use-planned-invoices";

const MOST_DAYS = 30;
const PERIODS_TO_PICK = 12;
const BY_HAND = "by_hand";
// Digits only. Matches "5" and "30"; rejects "-1", "1.5" and "".
// https://regex101.com/?flavor=javascript&regex=%5E%5Cd%2B%24&flags=gm&testString=5%0A30%0A-1%0A1.5
const WHOLE_NUMBER = /^\d+$/;

type TFormProps = {
  workspaceSlug: string;
  budget: Pick<TBudgetDetail, "id" | "name" | "starts_on">;
  invoicing: TRetainerInvoicing;
  onSaved: (invoicing: TRetainerInvoicing) => void;
  onClose: () => void;
};

function InvoicingForm({ workspaceSlug, budget, invoicing, onSaved, onClose }: TFormProps) {
  const { every, problems, can_send } = invoicing;
  // This one, or the first one when the retainer still has to start
  const thisOrFirst = budget.starts_on && budget.starts_on > today() ? budget.starts_on : today();
  // states
  const [billsAt, setBillsAt] = useState<TBillsAt>(invoicing.bills_at || "end");
  const [billsAs, setBillsAs] = useState(invoicing.bills_as);
  const [from, setFrom] = useState(() => getPeriodOf(invoicing.bills_from ?? thisOrFirst, every).starts_on);
  const [days, setDays] = useState(String(invoicing.approval_wait_days));
  const [daysError, setDaysError] = useState<string | undefined>();
  const [error, setError] = useState<string | undefined>();
  const [isSaving, setIsSaving] = useState(false);
  // hooks
  const { seesAll } = useInvoiceAccess(workspaceSlug);
  const { t } = useTranslation();
  const getPeriodName = usePeriodName();
  // derived values
  const isByHand = !billsAt;
  // Nobody has seen an invoice of this retainer yet, so a person looks at the first one
  const needsFirst = problems.some(({ key }) => key === "first_by_hand");
  const isSendOff = !can_send || !seesAll || (needsFirst && invoicing.bills_as !== "send");
  // One that was picked long ago stays in the list
  const periods = getPeriodsFrom(from < thisOrFirst ? from : thisOrFirst, every, PERIODS_TO_PICK);

  const handleSubmit = async () => {
    const typed = days.trim();
    if (!isByHand && (!WHOLE_NUMBER.test(typed) || Number(typed) > MOST_DAYS))
      return setDaysError(t("planned_invoices.retainer.wait_wrong"));
    setError(undefined);
    setIsSaving(true);
    try {
      const data = isByHand
        ? { bills_at: "" as const }
        : { bills_at: billsAt, bills_as: billsAs, bills_from: from, approval_wait_days: Number(typed) };
      onSaved(await plannedInvoicesService.updateInvoicing(workspaceSlug, budget.id, data, today()));
      setToast({ type: "success", title: t("planned_invoices.retainer.saved") });
      onClose();
    } catch (problem) {
      setError((problem as { error?: string } | undefined)?.error ?? t("client_portal.common.try_again"));
      setIsSaving(false);
    }
  };

  const getSendHint = (): string => {
    if (!can_send || !seesAll) return t("planned_invoices.retainer.ask_to_send");
    return t(isSendOff ? "planned_invoices.retainer.first_by_hand" : "planned_invoices.retainer.send_hint");
  };

  return (
    <DialogForm
      title={t("planned_invoices.retainer.dialog_title", { budget: budget.name })}
      submitLabel={t("client_portal.common.save")}
      isSaving={isSaving}
      error={error}
      onSubmit={() => void handleSubmit()}
      onCancel={onClose}
    >
      <RadioGroupField<string>
        name="bills_at"
        size="lg"
        density="comfortable"
        label={t("planned_invoices.retainer.when")}
        value={billsAt || BY_HAND}
        onValueChange={(value) => setBillsAt(value === "start" || value === "end" ? value : "")}
      >
        <RadioGroupFieldOption
          value="start"
          label={t("planned_invoices.retainer.at_start", { every })}
          description={t("planned_invoices.retainer.at_start_hint")}
        />
        <RadioGroupFieldOption
          value="end"
          label={t("planned_invoices.retainer.at_end", { every })}
          description={t("planned_invoices.retainer.at_end_hint")}
        />
        <RadioGroupFieldOption
          value={BY_HAND}
          label={t("planned_invoices.retainer.myself")}
          description={t("planned_invoices.retainer.myself_hint")}
        />
      </RadioGroupField>
      {!isByHand && (
        <>
          <RadioGroupField<string>
            name="bills_as"
            size="lg"
            density="comfortable"
            label={t("planned_invoices.retainer.what")}
            value={billsAs}
            onValueChange={(value) => setBillsAs(value === "send" ? "send" : "draft")}
          >
            <RadioGroupFieldOption
              value="draft"
              label={t("planned_invoices.retainer.draft")}
              description={t("planned_invoices.retainer.draft_hint")}
            />
            <RadioGroupFieldOption
              value="send"
              disabled={isSendOff}
              label={t("planned_invoices.retainer.send")}
              description={getSendHint()}
            />
          </RadioGroupField>
          <div className="grid gap-4 sm:grid-cols-2">
            <SelectField
              size="lg"
              label={t("planned_invoices.retainer.from", { every })}
              options={periods.map((period) => ({ value: period.starts_on, label: getPeriodName(period, every) }))}
              value={from}
              onValueChange={(value) => value && setFrom(value)}
            />
            <InputField
              size="lg"
              orientation="vertical"
              name="approval_wait_days"
              inputMode="numeric"
              autoComplete="off"
              maxLength={2}
              label={t("planned_invoices.retainer.wait")}
              hint={t("planned_invoices.retainer.wait_hint")}
              value={days}
              error={daysError}
              onChange={(e) => {
                setDays(e.target.value);
                setDaysError(undefined);
              }}
            />
          </div>
        </>
      )}
    </DialogForm>
  );
}

/** When a retainer makes its invoices, and whether someone looks at them first. */
export function InvoicingDialog(props: TFormProps & { isOpen: boolean }) {
  const { isOpen, ...form } = props;

  return (
    <FormDialog isOpen={isOpen} onClose={form.onClose} size="md">
      <InvoicingForm {...form} />
    </FormDialog>
  );
}
