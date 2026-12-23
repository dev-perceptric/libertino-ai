/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useState } from "react";
// plane imports
import { CheckboxField } from "@makeplane/propel/components/checkbox-field";
import { InputField } from "@makeplane/propel/components/input-field";
import { TextAreaField } from "@makeplane/propel/components/text-area-field";
import { useTranslation } from "@plane/i18n";
import type { TTaxRate } from "@plane/types";
// components
import { DialogForm, FormDialog } from "@/components/invoices/form-dialog";
// hooks
import { billingService } from "@/hooks/use-billing";
// local imports
import { readPercent } from "./percent";
import type { TSettingsError } from "./section";

type TFormProps = {
  workspaceSlug: string;
  /** The one to change. Without it, a new one is made. */
  rate: TTaxRate | undefined;
  /** The first rate starts as the usual one. */
  isFirst: boolean;
  onSaved: () => Promise<unknown>;
  onClose: () => void;
};

function TaxRateForm(props: TFormProps) {
  const { workspaceSlug, rate, isFirst, onSaved, onClose } = props;
  // states
  const [name, setName] = useState(rate?.name ?? "");
  const [percent, setPercent] = useState(rate?.percent ?? "");
  const [note, setNote] = useState(rate?.note ?? "");
  const [isDefault, setIsDefault] = useState(rate?.is_default ?? isFirst);
  const [error, setError] = useState<TSettingsError | undefined>();
  const [isSaving, setIsSaving] = useState(false);
  // hooks
  const { t } = useTranslation();
  // derived values
  const isLocked = Boolean(rate?.is_used);
  const errorOf = (field: string) => (error?.field === field ? error.message : undefined);

  const save = async () => {
    const value = readPercent(percent);
    if (!name.trim()) return setError({ field: "name", message: t("billing_settings.tax.name_required") });
    if (value === undefined) return setError({ field: "percent", message: t("billing_settings.tax.percent_wrong") });
    const data = {
      name: name.trim(),
      is_default: isDefault,
      ...(isLocked ? {} : { percent: value, note: note.trim() }),
    };
    setError(undefined);
    setIsSaving(true);
    try {
      await (rate
        ? billingService.updateTaxRate(workspaceSlug, rate.id, data)
        : billingService.createTaxRate(workspaceSlug, data));
      await onSaved();
      onClose();
    } catch (problem) {
      const { field, error: message } = (problem ?? {}) as { field?: string; error?: string };
      setError({ field, message: message ?? t("client_portal.common.try_again") });
      setIsSaving(false);
    }
  };

  return (
    <DialogForm
      title={t(rate ? "billing_settings.tax.edit" : "billing_settings.tax.add")}
      submitLabel={t("client_portal.common.save")}
      isSaving={isSaving}
      error={["name", "percent", "note"].includes(error?.field ?? "") ? undefined : error?.message}
      onSubmit={() => void save()}
      onCancel={onClose}
    >
            <InputField
              size="lg"
              orientation="vertical"
              name="name"
              autoComplete="off"
              maxLength={60}
              label={t("billing_settings.tax.name")}
              hint={t("billing_settings.tax.name_hint")}
              value={name}
              error={errorOf("name")}
              onChange={(e) => setName(e.target.value)}
            />
            <InputField
              size="lg"
              orientation="vertical"
              name="percent"
              inputMode="decimal"
              autoComplete="off"
              maxLength={8}
              label={t("billing_settings.tax.percent")}
              hint={isLocked ? t("billing_settings.tax.used") : undefined}
              value={percent}
              disabled={isLocked}
              error={errorOf("percent")}
              onChange={(e) => setPercent(e.target.value)}
            />
            <TextAreaField
              size="lg"
              name="note"
              autoResize
              rows={2}
              maxRows={5}
              maxLength={200}
              label={t("billing_settings.tax.note")}
              description={isLocked ? undefined : t("billing_settings.tax.note_hint")}
              value={note}
              disabled={isLocked}
              error={errorOf("note")}
              onChange={(e) => setNote(e.target.value)}
            />
            {!rate?.is_archived && (
              <CheckboxField
                size="lg"
                label={t("billing_settings.tax.is_default")}
                checked={isDefault}
                onCheckedChange={(checked) => setIsDefault(checked)}
              />
            )}
    </DialogForm>
  );
}

/** Add a tax rate or change one. */
export function TaxRateDialog(props: TFormProps & { isOpen: boolean }) {
  const { isOpen, ...form } = props;

  return (
    <FormDialog isOpen={isOpen} onClose={form.onClose}>
      <TaxRateForm {...form} />
    </FormDialog>
  );
}
