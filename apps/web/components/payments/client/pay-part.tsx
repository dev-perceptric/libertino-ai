/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

// plane imports
import { InputField } from "@makeplane/propel/components/input-field";
import { useTranslation } from "@plane/i18n";

type Props = { currency: string; value: string; error?: string; onChange: (value: string) => void };

/** How much of an invoice to pay now. */
export function PayPart({ currency, value, error, onChange }: Props) {
  // hooks
  const { t } = useTranslation();

  return (
    <div className="w-full max-w-72">
      <InputField
        size="lg"
        orientation="vertical"
        name="amount"
        inputMode="decimal"
        autoComplete="off"
        maxLength={16}
        // They just asked for it
        // oxlint-disable-next-line jsx_a11y/no-autofocus
        autoFocus
        label={`${t("payments.pay.part_amount")} (${currency})`}
        hint={t("payments.pay.part_hint")}
        value={value}
        error={error}
        onChange={(e) => onChange(e.target.value)}
      />
    </div>
  );
}
