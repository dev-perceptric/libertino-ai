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
import { TextAreaField } from "@makeplane/propel/components/text-area-field";
import { useTranslation } from "@plane/i18n";
import type { TInvoice, TInvoiceLine, TInvoiceProblem } from "@plane/types";
// components
import { useMoney, useNumbers } from "@/components/budgets/helper";
// hooks
import { invoiceService } from "@/hooks/use-invoices";
// local imports
import { DialogForm, FormDialog } from "./form-dialog";
import { HasDraft } from "./has-draft";

type TFormProps = {
  workspaceSlug: string;
  invoice: TInvoice;
  /** How much to credit, tax included, when that's known. It fills in the lines */
  amount?: string;
  /** Gets the id of the draft */
  onMade: (invoiceId: string) => void;
  onClose: () => void;
};

type TAgain = "yes" | "no";

/** Lines from the top until they come to this amount. Lines are without tax. */
const pickLines = ({ lines, content }: TInvoice, amount: string | undefined): { id: string; amount: string }[] => {
  if (!amount || !Number(content.total)) return [];
  let rest = Number(((Number(amount) * Number(content.subtotal)) / Number(content.total)).toFixed(2));
  return lines.flatMap(({ id, left }) => {
    const credited = Math.min(rest, Number(left));
    if (credited <= 0) return [];
    rest = Number((rest - credited).toFixed(2));
    // A whole line needs no amount
    return [{ id, amount: credited === Number(left) ? "" : credited.toFixed(2) }];
  });
};

function CreditForm({ workspaceSlug, invoice, amount: known, onMade, onClose }: TFormProps) {
  const { number, currency } = invoice;
  const lines = invoice.lines.filter(({ left }) => Number(left));
  // hooks
  const formatMoney = useMoney();
  const { read, edit } = useNumbers();
  const { t } = useTranslation();
  // states
  const [ids, setIds] = useState(() => pickLines(invoice, known).map(({ id }) => id));
  const [amounts, setAmounts] = useState<Record<string, string>>(() =>
    Object.fromEntries(pickLines(invoice, known).map(({ id, amount }) => [id, edit(amount)]))
  );
  const [again, setAgain] = useState<TAgain>("yes");
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | undefined>();
  const [draftId, setDraftId] = useState<string | undefined>();
  const [isSaving, setIsSaving] = useState(false);
  // derived values
  const picked = lines.filter(({ id }) => ids.includes(id));
  const getAmount = (id: string) => amounts[id]?.trim() ?? "";
  const isPart = ({ id, amount, left }: TInvoiceLine) => {
    const typed = getAmount(id);
    return Number(typed ? read(typed) : left) !== Number(amount);
  };
  // A typed line has no work to give back, and work goes back only as a whole line
  const canReturn = (line: TInvoiceLine) => Boolean(line.budget_id) && !isPart(line);

  const handleSubmit = async () => {
    setError(undefined);
    setDraftId(undefined);
    if (!picked.length) return setError(t("invoices.credit.pick_line"));
    if (picked.some(({ id }) => getAmount(id) && read(getAmount(id)) === undefined))
      return setError(t("invoices.edit.invalid_number"));
    setIsSaving(true);
    try {
      const draft = await invoiceService.credit(workspaceSlug, invoice.id, {
        lines: picked.map((line) => ({
          line_id: line.id,
          amount: getAmount(line.id) ? (read(getAmount(line.id)) ?? null) : null,
          bill_again: canReturn(line) && again === "yes",
        })),
        note: note.trim(),
      });
      onMade(draft.id);
    } catch (reason) {
      const problem = (reason ?? {}) as TInvoiceProblem;
      if (problem.code === "has_draft") setDraftId(problem.id);
      else setError(problem.error ?? t("client_portal.common.try_again"));
      setIsSaving(false);
    }
  };

  return (
    <DialogForm
      title={t("invoices.credit.title", { number })}
      description={t("invoices.credit.description")}
      submitLabel={t("invoices.credit.create")}
      isSaving={isSaving}
      error={error}
      onSubmit={() => void handleSubmit()}
      onCancel={onClose}
    >
      <fieldset className="flex min-w-0 flex-col gap-3">
        <legend className="sr-only">{t("invoices.credit.description")}</legend>
        {lines.map((line) => {
          const [name] = line.text.split("\n");
          const isPicked = ids.includes(line.id);
          return (
            <div key={line.id} className="flex flex-col gap-2">
              <CheckboxField
                size="lg"
                label={name}
                description={formatMoney(line.left ?? line.amount, currency)}
                checked={isPicked}
                onCheckedChange={(checked) => {
                  setIds((current) => (checked ? [...current, line.id] : current.filter((id) => id !== line.id)));
                  setError(undefined);
                }}
              />
              {isPicked && (
                <div className="ps-7">
                  <InputField
                    size="md"
                    orientation="vertical"
                    inputMode="decimal"
                    autoComplete="off"
                    maxLength={16}
                    label={t("invoices.credit.amount_of", { name })}
                    hint={t(
                      line.budget_id && line.left === line.amount && isPart(line)
                        ? "invoices.credit.part_hint"
                        : "invoices.credit.all_of_it"
                    )}
                    value={amounts[line.id] ?? ""}
                    onChange={(e) => {
                      setAmounts((current) => ({ ...current, [line.id]: e.target.value }));
                      setError(undefined);
                    }}
                  />
                </div>
              )}
            </div>
          );
        })}
      </fieldset>
      {picked.some(canReturn) && (
        <RadioGroupField<TAgain>
          name="again"
          size="lg"
          density="comfortable"
          label={t("invoices.credit.again")}
          value={again}
          onValueChange={(value) => {
            setAgain(value);
            setError(undefined);
          }}
        >
          <RadioGroupFieldOption
            value="yes"
            label={t("invoices.credit.again_yes")}
            description={t("invoices.credit.again_yes_hint")}
          />
          <RadioGroupFieldOption
            value="no"
            label={t("invoices.credit.again_no")}
            description={t("invoices.credit.again_no_hint")}
          />
        </RadioGroupField>
      )}
      <TextAreaField
        size="lg"
        name="note"
        autoResize
        rows={2}
        maxRows={6}
        maxLength={2000}
        label={t("invoices.credit.note")}
        description={t("invoices.credit.note_hint")}
        value={note}
        onChange={(e) => setNote(e.target.value)}
      />
      {draftId && <HasDraft workspaceSlug={workspaceSlug} draftId={draftId} />}
    </DialogForm>
  );
}

/** Take back a part of a sent invoice. It makes a draft credit note, so there's time to check it. */
export function CreditDialog(props: TFormProps & { isOpen: boolean }) {
  const { isOpen, ...form } = props;

  return (
    <FormDialog isOpen={isOpen} onClose={form.onClose}>
      <CreditForm {...form} />
    </FormDialog>
  );
}
