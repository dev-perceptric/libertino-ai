/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useState } from "react";
// plane imports
import { InputField } from "@makeplane/propel/components/input-field";
import { RadioGroupField, RadioGroupFieldOption } from "@makeplane/propel/components/radio-group-field";
import { useTranslation } from "@plane/i18n";
import type { TBankDetails } from "@plane/types";

type TKind = "iban" | "account";
type TField = keyof TBankDetails;

const FIELDS: Record<TKind, TField[]> = {
  iban: ["holder", "iban", "bic", "bank_name", "note"],
  account: ["holder", "account_number", "bank_code", "bic", "bank_name", "note"],
};

const MAX_LENGTHS: Record<TField, number> = {
  holder: 200,
  bank_name: 200,
  iban: 50,
  bic: 20,
  account_number: 50,
  bank_code: 50,
  note: 500,
};

/** Without the fields that are empty, which is how the server keeps it. */
export const cleanBank = (bank: TBankDetails): TBankDetails =>
  Object.fromEntries(
    Object.entries(bank)
      .map(([field, value]) => [field, value.trim()])
      .filter(([, value]) => value)
  );

export const isSameBank = (one: TBankDetails, other: TBankDetails): boolean => {
  const [mine, theirs] = [cleanBank(one), cleanBank(other)];
  const fields = [...new Set([...Object.keys(mine), ...Object.keys(theirs)])] as TField[];
  return fields.every((field) => mine[field] === theirs[field]);
};

type Props = {
  value: TBankDetails;
  onChange: (value: TBankDetails) => void;
  error?: { field?: string; message: string };
};

/** Where clients pay: an IBAN, or a number with the code of the bank for countries without one. */
export function BankFields(props: Props) {
  const { value, onChange, error } = props;
  // states
  const [kind, setKind] = useState<TKind>(value.account_number && !value.iban ? "account" : "iban");
  // hooks
  const { t } = useTranslation();
  // derived values
  const labels: Record<TField, { label: string; hint?: string }> = {
    holder: { label: t("billing_settings.bank.holder") },
    bank_name: { label: t("billing_settings.bank.bank_name") },
    iban: { label: t("billing_settings.bank.iban") },
    bic: { label: t("billing_settings.bank.bic") },
    account_number: { label: t("billing_settings.bank.account_number") },
    bank_code: { label: t("billing_settings.bank.bank_code"), hint: t("billing_settings.bank.bank_code_hint") },
    note: { label: t("billing_settings.bank.note"), hint: t("billing_settings.bank.note_hint") },
  };
  const isShown = FIELDS[kind].some((field) => field === error?.field);

  const handleKind = (next: TKind) => {
    setKind(next);
    // What's out of sight isn't kept, or an old account would still be on the invoice
    onChange(Object.fromEntries(Object.entries(value).filter(([field]) => FIELDS[next].includes(field as TField))));
  };

  return (
    <div className="flex flex-col gap-4">
      <RadioGroupField<TKind>
        name="account_kind"
        size="lg"
        density="comfortable"
        orientation="horizontal"
        label={t("billing_settings.bank.kind")}
        value={kind}
        onValueChange={handleKind}
      >
        <RadioGroupFieldOption value="iban" label={t("billing_settings.bank.with_iban")} />
        <RadioGroupFieldOption value="account" label={t("billing_settings.bank.without_iban")} />
      </RadioGroupField>
      <div className="grid gap-4 sm:grid-cols-2">
        {FIELDS[kind].map((field) => (
          <InputField
            key={field}
            size="lg"
            orientation="vertical"
            name={field}
            autoComplete="off"
            maxLength={MAX_LENGTHS[field]}
            label={labels[field].label}
            hint={labels[field].hint}
            value={value[field] ?? ""}
            error={error?.field === field ? error.message : undefined}
            onChange={(e) => onChange({ ...value, [field]: e.target.value })}
          />
        ))}
      </div>
      {error && !isShown && (
        <p role="alert" className="text-body-xs-regular text-danger-primary">
          {error.message}
        </p>
      )}
    </div>
  );
}
