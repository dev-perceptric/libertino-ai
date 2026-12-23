/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useMemo } from "react";
// plane imports
import { ComboboxField } from "@makeplane/propel/components/combobox-field";
import { InputField } from "@makeplane/propel/components/input-field";
import { useTranslation } from "@plane/i18n";
import type { TBillingAddress } from "@plane/types";
// components
import { getIntlLocale } from "@/components/time-tracking/helper";
import { useCountryNames } from "@/components/working-hours/use-country-names";
// local imports
import { COUNTRIES } from "./countries";

type TCountry = { code: string; name: string };

const getCode = (country: TCountry) => country.code;
const getName = (country: TCountry) => country.name;

export const isSameAddress = (one: TBillingAddress, other: TBillingAddress): boolean =>
  (Object.keys(one) as (keyof TBillingAddress)[]).every((field) => one[field].trim() === other[field].trim());

type Props = {
  value: TBillingAddress;
  onChange: (value: TBillingAddress) => void;
  /** What the server said about a part of it */
  error?: string;
  /** Lets the browser fill in the reader's own address. Off for the address of somebody else. */
  isOwn?: boolean;
  disabled?: boolean;
};

/** An address in the order people write it. */
export function AddressFields(props: Props) {
  const { value, onChange, error, isOwn, disabled } = props;
  // hooks
  const { t, currentLocale } = useTranslation();
  const getCountryName = useCountryNames();
  const countries = useMemo(
    () =>
      COUNTRIES.map((code) => ({ code, name: getCountryName(code) })).toSorted((one, other) =>
        one.name.localeCompare(other.name, getIntlLocale(currentLocale))
      ),
    [getCountryName, currentLocale]
  );

  const renderText = (field: Exclude<keyof TBillingAddress, "country">, autoComplete: string, maxLength: number) => (
    <InputField
      size="lg"
      orientation="vertical"
      name={field}
      autoComplete={isOwn ? autoComplete : "off"}
      maxLength={maxLength}
      label={t(`billing_settings.address.${field}`)}
      value={value[field]}
      disabled={disabled}
      onChange={(e) => onChange({ ...value, [field]: e.target.value })}
    />
  );

  return (
    <div className="flex flex-col gap-4">
      {renderText("line1", "address-line1", 200)}
      {renderText("line2", "address-line2", 200)}
      <div className="grid gap-4 sm:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]">
        {renderText("postal_code", "postal-code", 20)}
        {renderText("city", "address-level2", 100)}
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        {renderText("region", "address-level1", 100)}
        <ComboboxField<string, TCountry>
          size="lg"
          label={t("billing_settings.address.country")}
          items={countries}
          value={value.country || null}
          onValueChange={(country) => onChange({ ...value, country: country ?? "" })}
          getItemValue={getCode}
          getItemLabel={getName}
          empty={t("common.search.no_matches_found")}
          searchLabel={t("common.search.label")}
          placeholder={t("billing_settings.address.no_country")}
          disabled={disabled}
        />
      </div>
      {error && (
        <p role="alert" className="text-body-xs-regular text-danger-primary">
          {error}
        </p>
      )}
    </div>
  );
}
