/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useState } from "react";
// plane imports
import { InputField } from "@makeplane/propel/components/input-field";
import { SelectField } from "@makeplane/propel/components/select-field";
import { TextAreaField } from "@makeplane/propel/components/text-area-field";
import { useTranslation } from "@plane/i18n";
import type { TInvoiceLine, TInvoiceLinePayload, TPriceUnit } from "@plane/types";
// components
import { readPercent } from "@/components/billing-settings/percent";
import { useMoney, useNumbers } from "@/components/budgets/helper";
import { today } from "@/components/time-tracking/helper";
// hooks
import { useClientBilling, useTaxRates } from "@/hooks/use-billing";
import { invoiceService } from "@/hooks/use-invoices";
// local imports
import { DialogForm, FormDialog } from "./form-dialog";
import type { TDraft } from "./use-draft";
import { getError } from "./use-draft";

const NO_TAX = "none";
const UNITS: TPriceUnit[] = ["hour", "day", "piece"];

type TErrors = Partial<Record<"text" | "quantity" | "price" | "amount" | "discount" | "form", string>>;

// A select is at least 18rem wide by itself, which is wider than its column here
const NARROW_SELECT = "min-w-0 [&_button]:w-full [&_button]:min-w-0 [&>*]:w-full";

type TFormProps = {
  draft: TDraft;
  /** The one to change. Without it, a line is added. */
  line: TInvoiceLine | undefined;
  onClose: () => void;
};

/** Every field of a line. Hours and parts of a fixed price have an amount, a typed line has a quantity and a price. */
function LineForm({ draft, line, onClose }: TFormProps) {
  const { workspaceSlug, invoice, save } = draft;
  // hooks
  const { data: rates } = useTaxRates(workspaceSlug);
  const { data: client } = useClientBilling(workspaceSlug, invoice.client_id);
  const { t } = useTranslation();
  const formatMoney = useMoney();
  const { read, edit } = useNumbers();
  // derived values
  const isTyped = !line?.budget_id;
  const usualRateId = client?.tax_rate_id ?? rates?.find(({ is_default }) => is_default)?.id ?? null;
  const start = {
    text: line?.text ?? "",
    quantity: line ? edit(line.quantity) : "1",
    unit: line?.unit || ("piece" as const),
    price: line ? edit(line.price) : "",
    amount: line ? edit(line.amount) : "",
    discount: line && Number(line.discount) ? edit(line.discount) : "",
  };
  // states
  const [values, setValues] = useState(start);
  const [pickedRate, setPickedRate] = useState<string | null | undefined>(line ? line.tax_rate_id : undefined);
  const [errors, setErrors] = useState<TErrors>({});
  const [isSaving, setIsSaving] = useState(false);
  // The usual one can still load when this opens
  const rateId = pickedRate === undefined ? usualRateId : pickedRate;

  const change = (data: Partial<typeof start>) => {
    setValues((current) => ({ ...current, ...data }));
    setErrors({});
  };

  const check = (): TErrors => {
    const wrong = t("invoices.edit.invalid_number");
    return {
      text: values.text.trim() ? undefined : t("invoices.edit.text_required"),
      ...(isTyped
        ? {
            quantity: read(values.quantity) === undefined ? wrong : undefined,
            price: read(values.price) === undefined ? wrong : undefined,
          }
        : { amount: read(values.amount) === undefined ? wrong : undefined }),
      discount:
        values.discount.trim() && readPercent(values.discount) === undefined
          ? t("invoices.edit.invalid_percent")
          : undefined,
    };
  };

  const handleSave = async () => {
    const found = check();
    setErrors(found);
    if (Object.values(found).some(Boolean)) return;
    const data: TInvoiceLinePayload = { text: values.text.trim(), tax_rate_id: rateId };
    if (isTyped) Object.assign(data, { quantity: read(values.quantity), unit: values.unit, price: read(values.price) });
    // An amount that's sent counts as typed by hand, so only when it is
    else if (values.amount !== start.amount) data.amount = read(values.amount);
    if (values.discount !== start.discount) data.discount = readPercent(values.discount) ?? "0";
    const { discount, ...rest } = data;

    setIsSaving(true);
    const result = await save(async (version, isConfirmed) => {
      if (line)
        return invoiceService.updateLine(
          workspaceSlug,
          invoice.id,
          line.id,
          { ...data, version, ...(isConfirmed && { is_confirmed: true }) },
          today()
        );
      const added = await invoiceService.addLine(workspaceSlug, invoice.id, { ...rest, version }, today());
      const newLine = added.lines.at(-1);
      // A new line has no discount yet
      if (!discount || !newLine) return added;
      return invoiceService.updateLine(
        workspaceSlug,
        invoice.id,
        newLine.id,
        { discount, version: added.version },
        today()
      );
    });
    setIsSaving(false);
    const problem = getError(result);
    if (problem) setErrors({ form: problem });
    else if (result !== "dropped") onClose();
  };

  const renderNumber = (field: "quantity" | "price" | "amount" | "discount", label: string, hint?: string) => (
    <InputField
      size="lg"
      orientation="vertical"
      name={field}
      inputMode="decimal"
      autoComplete="off"
      maxLength={16}
      label={label}
      hint={hint}
      value={values[field]}
      error={errors[field]}
      onChange={(e) => change({ [field]: e.target.value })}
    />
  );

  return (
    <DialogForm
      title={t(line ? "invoices.edit.edit_line" : "invoices.edit.add_line")}
      description={
        line?.budget_id
          ? t(`invoices.edit.${line.is_hours ? "hours" : line.is_expense ? "expense" : "part"}_fixed`)
          : undefined
      }
      submitLabel={t("invoices.edit.line_saved")}
      isSaving={isSaving}
      error={errors.form}
      onSubmit={() => void handleSave()}
      onCancel={onClose}
    >
      <TextAreaField
        size="lg"
        name="text"
        autoResize
        rows={2}
        maxRows={8}
        maxLength={2000}
        label={t("invoices.document.description")}
        value={values.text}
        error={errors.text}
        onChange={(e) => change({ text: e.target.value })}
      />
      {isTyped ? (
        <div className="grid grid-cols-2 gap-4 sm:grid-cols-3">
          {renderNumber("quantity", t("invoices.document.quantity"))}
          <div className={NARROW_SELECT}>
            <SelectField
              size="lg"
              label={t("invoices.edit.unit")}
              options={UNITS.map((value) => ({ value, label: t(`budgets.unit.${value}`) }))}
              value={values.unit}
              onValueChange={(unit) => unit && change({ unit })}
            />
          </div>
          <span className="max-sm:col-span-2">
            {renderNumber("price", `${t("invoices.document.price")} (${invoice.currency})`)}
          </span>
        </div>
      ) : (
        renderNumber(
          "amount",
          `${t("invoices.document.amount")} (${invoice.currency})`,
          (line.is_hours || line.is_expense) && line.is_custom
            ? t("invoices.edit.usual", { amount: formatMoney(line.usual, invoice.currency) })
            : undefined
        )
      )}
      <div className="grid gap-4 sm:grid-cols-2">
        <div className={NARROW_SELECT}>
          <SelectField
            size="lg"
            label={t("invoices.document.tax")}
            options={[
              { value: NO_TAX, label: t("invoices.edit.no_tax") },
              ...(rates ?? [])
                .filter(({ id, is_archived }) => !is_archived || id === rateId)
                .map(({ id, name }) => ({ value: id, label: name })),
            ]}
            value={rateId ?? NO_TAX}
            onValueChange={(value) => setPickedRate(value === NO_TAX ? null : value)}
          />
        </div>
        {renderNumber("discount", t("invoices.edit.discount_percent"))}
      </div>
    </DialogForm>
  );
}

export function LineDialog(props: TFormProps & { isOpen: boolean }) {
  const { isOpen, ...form } = props;

  return (
    <FormDialog isOpen={isOpen} onClose={form.onClose}>
      <LineForm key={form.line?.id ?? "new"} {...form} />
    </FormDialog>
  );
}
