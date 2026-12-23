/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useState } from "react";
// plane imports
import { SelectField } from "@makeplane/propel/components/select-field";
import { useTranslation } from "@plane/i18n";
// components
import { PortalListLoader, PortalLoadError } from "@/components/client-portal/portal/load-states";
import { today } from "@/components/time-tracking/helper";
// hooks
import { invoiceService, useInvoiceChoices } from "@/hooks/use-invoices";
// local imports
import { BudgetChoices, useReadPart } from "./budget-choices";
import { DialogForm, FormDialog } from "./form-dialog";
import type { TBudgetPick } from "./picks";
import { getFirstPick, hasPick, toInvoicePick } from "./picks";
import type { TDraft } from "./use-draft";
import { getError } from "./use-draft";

type TFormProps = { draft: TDraft; onClose: () => void };

function BillMoreForm({ draft, onClose }: TFormProps) {
  const { workspaceSlug, invoice, save } = draft;
  // states
  const [budgetId, setBudgetId] = useState<string | undefined>();
  const [picks, setPicks] = useState<Record<string, TBudgetPick>>({});
  const [error, setError] = useState<string | undefined>();
  const [isSaving, setIsSaving] = useState(false);
  // hooks
  const { data: choices, error: loadError, mutate } = useInvoiceChoices(workspaceSlug, { client: invoice.client_id });
  const readPart = useReadPart();
  const { t } = useTranslation();
  // derived values
  const budgets = choices?.budgets.filter(({ currency }) => currency === invoice.currency) ?? [];
  const budget = budgets.find(({ id }) => id === budgetId) ?? budgets[0];
  const pick = budget && (picks[budget.id] ?? getFirstPick(budget));

  const handleSave = async () => {
    if (!budget || !pick || !hasPick(pick)) return setError(t("invoices.wizard.pick_something"));
    const part = readPart(pick);
    if (pick.hasPart && part === undefined) return setError(t("invoices.wizard.part_required"));
    // Its hours stay together in the way they are on this invoice
    const groupBy = invoice.budgets.find(({ id }) => id === budget.id)?.group_by ?? undefined;
    const data = toInvoicePick(budget, pick, today(), part, groupBy);
    setIsSaving(true);
    const result = await save((version, isConfirmed) =>
      invoiceService.addLine(workspaceSlug, invoice.id, { ...data, version, is_confirmed: isConfirmed }, today())
    );
    setIsSaving(false);
    setError(getError(result));
    if (result === "saved") onClose();
  };

  const renderContent = () => {
    if (!choices)
      return loadError ? <PortalLoadError onRetry={() => void mutate()} /> : <PortalListLoader />;
    if (!budget || !pick)
      return <p className="text-body-sm-regular text-tertiary">{t("invoices.wizard.nothing_to_bill")}</p>;
    return (
      <>
        {budgets.length > 1 && (
          <SelectField
            size="lg"
            label={t("invoices.side.budgets")}
            options={budgets.map(({ id, name }) => ({ value: id, label: name }))}
            value={budget.id}
            onValueChange={(id) => setBudgetId(id ?? undefined)}
          />
        )}
        <fieldset className="flex min-w-0 flex-col gap-3">
          <legend className="mb-3 text-body-sm-medium break-words text-primary">{budget.name}</legend>
          <BudgetChoices
            budget={budget}
            pick={pick}
            onChange={(value) => {
              setPicks((current) => ({ ...current, [budget.id]: value }));
              setError(undefined);
            }}
          />
        </fieldset>
      </>
    );
  };

  return (
    <DialogForm
      title={t("invoices.edit.add_budget")}
      description={t("invoices.wizard.what_description")}
      submitLabel={t("invoices.edit.add")}
      isSaving={isSaving}
      isDisabled={!budget}
      error={error}
      onSubmit={() => void handleSave()}
      onCancel={onClose}
    >
      {renderContent()}
    </DialogForm>
  );
}

/** Put something else of a budget on a draft. */
export function BillMoreDialog(props: TFormProps & { isOpen: boolean }) {
  const { isOpen, ...form } = props;

  return (
    <FormDialog isOpen={isOpen} onClose={form.onClose}>
      <BillMoreForm {...form} />
    </FormDialog>
  );
}
