/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useState } from "react";
// plane imports
import { InputField } from "@makeplane/propel/components/input-field";
import { SelectField } from "@makeplane/propel/components/select-field";
import { useTranslation } from "@plane/i18n";
// local imports
import { USUAL_DAYS } from "./days";

const OTHER = "other";
const EMPTY = "empty";

type Props = {
  /** As text, so a number that isn't right stays on screen */
  value: string;
  onChange: (value: string) => void;
  /** The first choice, for nothing picked */
  emptyLabel?: string;
  hint?: string;
  error?: string;
  disabled?: boolean;
};

/** Days to pay: the usual ones, or any other number. */
export function DaysField(props: Props) {
  const { value, onChange, emptyLabel, hint, error, disabled } = props;
  // states
  const [isOther, setIsOther] = useState(Boolean(value) && !USUAL_DAYS.some((days) => String(days) === value));
  // hooks
  const { t } = useTranslation();

  return (
    <div className="flex flex-col gap-3">
      <SelectField
        size="lg"
        label={t("billing_settings.days.label")}
        hint={hint}
        disabled={disabled}
        options={[
          ...(emptyLabel ? [{ value: EMPTY, label: emptyLabel }] : []),
          ...USUAL_DAYS.map((days) => ({
            value: String(days),
            label: t("billing_settings.days.days", { count: days }),
          })),
          { value: OTHER, label: t("billing_settings.days.other") },
        ]}
        value={isOther ? OTHER : value || (emptyLabel ? EMPTY : null)}
        placeholder={t("billing_settings.not_filled_in")}
        error={isOther ? undefined : error}
        onValueChange={(picked) => {
          setIsOther(picked === OTHER);
          onChange(picked && picked !== OTHER && picked !== EMPTY ? picked : "");
        }}
      />
      {isOther && (
        <InputField
          size="lg"
          orientation="vertical"
          name="payment_days"
          inputMode="numeric"
          autoComplete="off"
          maxLength={3}
          label={t("billing_settings.days.other")}
          value={value}
          error={error}
          disabled={disabled}
          onChange={(e) => onChange(e.target.value)}
        />
      )}
    </div>
  );
}
