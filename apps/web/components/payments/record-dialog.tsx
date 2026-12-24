/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useState } from "react";
// plane imports
import { CheckboxField } from "@makeplane/propel/components/checkbox-field";
import { InputField } from "@makeplane/propel/components/input-field";
import { RadioGroupField, RadioGroupFieldOption } from "@makeplane/propel/components/radio-group-field";
import { SelectField } from "@makeplane/propel/components/select-field";
import { setToast } from "@plane/blocks/toast";
import { useTranslation } from "@plane/i18n";
import type { TInvoice, TInvoicePayment, TInvoicePayments, TPaymentHow, TPaymentPayload } from "@plane/types";
// components
import { useMoney, useNumbers } from "@/components/budgets/helper";
import { DialogForm, FormDialog } from "@/components/invoices/form-dialog";
import { parseDay, today } from "@/components/time-tracking/helper";
// hooks
import { paymentsService } from "@/hooks/use-payments";
// local imports
import { getDifference } from "./amounts";
import { DayField } from "./day-field";

const HOWS: TPaymentHow[] = ["transfer", "cash", "card", "bank_debit", "other"];
const LONGEST_NOTE = 500;

type TKind = NonNullable<TPaymentPayload["kind"]>;

const TITLES = {
  payment: "payments.record.saved",
  refund: "payments.record.saved_refund",
  written_off: "payments.record.saved_write_off",
} as const;

type TFormProps = {
  workspaceSlug: string;
  invoice: Pick<TInvoice, "id" | "client_name">;
  payments: TInvoicePayments;
  /** The one to change. Without it, a new one */
  payment?: TInvoicePayment;
  onSaved: (payments: TInvoicePayments) => void;
  onClose: () => void;
};

type TErrors = Partial<Record<"amount" | "date" | "how" | "note" | "form", string>>;

function RecordForm({ workspaceSlug, invoice, payments, payment, onSaved, onClose }: TFormProps) {
  const { currency, left } = payments;
  const isOpen = Number(left) > 0;
  // hooks
  const { read, edit } = useNumbers();
  const formatMoney = useMoney();
  const { t } = useTranslation();
  // states
  const [kind, setKind] = useState<TKind>(isOpen ? "payment" : "refund");
  const [amount, setAmount] = useState(() => edit(payment ? payment.amount : isOpen ? left : ""));
  const [date, setDate] = useState<string | null>(payment?.date ?? today());
  const [how, setHow] = useState<TPaymentHow>(payment?.how || "transfer");
  const [note, setNote] = useState(payment?.note ?? "");
  const [writesOff, setWritesOff] = useState(false);
  const [errors, setErrors] = useState<TErrors>({});
  const [isSaving, setIsSaving] = useState(false);
  // derived values
  const currentKind = payment?.kind ?? kind;
  const typed = read(amount);
  // Without the one that's changing, this much is open
  const canCome = payment?.kind === "payment" ? String(Number(left) + Number(payment.amount)) : left;
  const difference = typed && currentKind === "payment" ? Number(getDifference(canCome, typed, currency)) : 0;
  const rest = formatMoney(Math.abs(difference), currency);
  const hasHow = currentKind === "payment" || currentKind === "refund";
  const isWritingOff = currentKind === "written_off" || (!payment && difference > 0 && writesOff);
  const canRefund = payments.payments.some(({ kind: other, state }) => other === "payment" && state === "done");

  const handleSubmit = async () => {
    const found: TErrors = {
      ...(typed && Number(typed) > 0 ? {} : { amount: t("payments.record.amount_required") }),
      ...(date ? {} : { date: t("who_owes.pick_day") }),
      ...(isWritingOff && !note.trim() ? { note: t("payments.record.why_required") } : {}),
    };
    setErrors(found);
    if (!typed || !date || Object.keys(found).length) return;
    setIsSaving(true);
    const data: TPaymentPayload = { amount: typed, date, note: note.trim(), ...(hasHow ? { how } : {}) };
    try {
      onSaved(
        payment
          ? await paymentsService.update(workspaceSlug, invoice.id, payment.id, data, today())
          : await paymentsService.record(
              workspaceSlug,
              invoice.id,
              { ...data, kind, write_off_rest: kind === "payment" && isWritingOff },
              today()
            )
      );
      setToast({ type: "success", title: t(payment ? "billing_settings.saved" : TITLES[kind]) });
      onClose();
    } catch (problem) {
      const { error, field } = (problem ?? {}) as { error?: string; field?: string };
      const place = field === "amount" || field === "date" || field === "how" || field === "note" ? field : "form";
      setErrors({ [place]: error ?? t("client_portal.common.try_again") });
      setIsSaving(false);
    }
  };

  const renderDifference = () => {
    if (!typed || !difference) return null;
    if (difference < 0)
      return t("payments.record.over", { amount: rest, client: invoice.client_name });
    return t("payments.record.stays_open", { amount: rest });
  };

  return (
    <DialogForm
      title={t(payment ? "payments.record.title_change" : "payments.record.title")}
      submitLabel={t(payment ? "client_portal.common.save" : "payments.record.save")}
      isSaving={isSaving}
      error={errors.form}
      onSubmit={() => void handleSubmit()}
      onCancel={onClose}
    >
      {!payment && (isOpen || canRefund) && (
        <RadioGroupField<TKind>
          name="kind"
          size="lg"
          density="comfortable"
          label={t("payments.record.what")}
          value={kind}
          onValueChange={(value) => {
            setKind(value);
            setErrors({});
            setAmount(value === "refund" || !isOpen ? "" : edit(left));
          }}
        >
          {isOpen && <RadioGroupFieldOption value="payment" label={t("payments.record.paid")} />}
          {canRefund && (
            <RadioGroupFieldOption
              value="refund"
              label={t("payments.record.refunded")}
              description={t("payments.record.refunded_hint")}
            />
          )}
          {isOpen && (
            <RadioGroupFieldOption
              value="written_off"
              label={t("payments.record.written_off")}
              description={t("payments.record.written_off_hint")}
            />
          )}
        </RadioGroupField>
      )}
      <div className="grid gap-4 sm:grid-cols-2">
        <InputField
          size="lg"
          orientation="vertical"
          name="amount"
          inputMode="decimal"
          autoComplete="off"
          maxLength={16}
          label={`${t("payments.record.amount")} (${currency})`}
          value={amount}
          error={errors.amount}
          onChange={(e) => {
            setAmount(e.target.value);
            setErrors({});
          }}
        />
        <DayField
          label={t("payments.record.date")}
          value={date}
          maxDate={parseDay(today())}
          error={errors.date}
          onChange={(day) => {
            setDate(day);
            setErrors({});
          }}
        />
      </div>
      <output className="flex flex-col gap-3 text-body-xs-regular text-secondary empty:hidden">
        {renderDifference()}
        {!payment && difference > 0 && (
          <CheckboxField
            size="lg"
            label={t("payments.record.write_off_rest")}
            checked={writesOff}
            onCheckedChange={(checked) => {
              setWritesOff(checked);
              setErrors({});
            }}
          />
        )}
      </output>
      {hasHow && (
        <SelectField
          size="lg"
          label={t("payments.record.how")}
          options={HOWS.map((value) => ({ value, label: t(`payments.record.hows.${value}`) }))}
          value={how}
          error={errors.how}
          onValueChange={(value) => setHow(HOWS.find((item) => item === value) ?? how)}
        />
      )}
      <InputField
        size="lg"
        orientation="vertical"
        name="note"
        autoComplete="off"
        maxLength={LONGEST_NOTE}
        label={t(isWritingOff ? "payments.record.why" : "payments.record.note")}
        hint={t("payments.record.note_hint")}
        value={note}
        error={errors.note}
        onChange={(e) => {
          setNote(e.target.value);
          setErrors({});
        }}
      />
    </DialogForm>
  );
}

/** Money that came in, went back, or that nobody pays anymore. */
export function RecordDialog(props: TFormProps & { isOpen: boolean }) {
  const { isOpen, ...form } = props;

  return (
    <FormDialog isOpen={isOpen} onClose={form.onClose}>
      <RecordForm {...form} />
    </FormDialog>
  );
}
