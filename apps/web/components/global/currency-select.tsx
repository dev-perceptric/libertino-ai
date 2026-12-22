/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useMemo } from "react";
// plane imports
import { ComboboxField } from "@makeplane/propel/components/combobox-field";
import { useTranslation } from "@plane/i18n";
// components
import { getIntlLocale } from "@/components/time-tracking/helper";

type TCurrencyOption = { value: string; label: string };

const getValue = (option: TCurrencyOption) => option.value;
const getLabel = (option: TCurrencyOption) => option.label;

/** Every currency the browser knows, named in the reader's language. */
export function CurrencySelect(props: {
  label: string;
  hint?: string;
  value: string;
  onChange: (value: string) => void;
  disabled?: boolean;
}) {
  const { label, hint, value, onChange, disabled } = props;
  // hooks
  const { t, currentLocale } = useTranslation();
  const options = useMemo(() => {
    const names = new Intl.DisplayNames(getIntlLocale(currentLocale), { type: "currency" });
    return Intl.supportedValuesOf("currency").map((code) => ({ value: code, label: `${code} - ${names.of(code)}` }));
  }, [currentLocale]);

  return (
    <ComboboxField<string, TCurrencyOption>
      size="lg"
      label={label}
      hint={hint}
      items={options}
      value={value}
      onValueChange={(code) => {
        if (code) onChange(code);
      }}
      getItemValue={getValue}
      getItemLabel={getLabel}
      empty={t("common.search.no_matches_found")}
      searchLabel={t("common.search.label")}
      disabled={disabled}
    />
  );
}
