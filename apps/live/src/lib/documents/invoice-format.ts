/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { documentLanguage, LANGUAGES } from "./format";

export type TUnit = "hour" | "day" | "piece";

const MINUTES_IN_HOUR = 60;

type TAddress = Partial<Record<"line1" | "line2" | "postal_code" | "city" | "region" | "country", string>>;

// Where the postal code goes behind the city and its region
const POSTAL_CODE_LAST: ReadonlySet<string> = new Set(["AU", "CA", "GB", "IE", "IN", "NZ", "SG", "US", "ZA"]);

// Our fonts lack the narrow space
const clean = (text: string): string => text.replaceAll("\u202F", "\u00A0");

const localeOf = (language: string): string => LANGUAGES[documentLanguage(language)];

/** "21%", or "21 %" where that's how it's written. */
export const formatPercent = (percent: string, language: string): string =>
  clean(
    new Intl.NumberFormat(localeOf(language), { style: "percent", maximumFractionDigits: 3 }).format(
      Number(percent) / 100
    )
  );

/** "38 hr", "11 hr 5 min" or "45 min". Decimals of an hour would be rounded, and then the amount doesn't add up. */
export const formatHours = (minutes: number, language: string): string => {
  const write = (value: number, unit: "hour" | "minute"): string =>
    new Intl.NumberFormat(localeOf(language), { style: "unit", unit, unitDisplay: "short" }).format(value);
  const [hours, rest] = [Math.floor(minutes / MINUTES_IN_HOUR), minutes % MINUTES_IN_HOUR];
  const parts = [hours || !rest ? write(hours, "hour") : "", rest ? write(rest, "minute") : ""];
  return clean(parts.filter(Boolean).join(" "));
};

/** "38 hr", "2 days" or "3", in the words of the language. */
export const formatQuantity = (quantity: string | number, unit: TUnit, language: string): string =>
  clean(
    new Intl.NumberFormat(localeOf(language), {
      maximumFractionDigits: 2,
      ...(unit === "piece" ? {} : { style: "unit", unit, unitDisplay: "short" }),
    }).format(Number(quantity))
  );

/** "12 months" or "1 month". */
export const formatMonths = (count: number, language: string): string =>
  clean(new Intl.NumberFormat(localeOf(language), { style: "unit", unit: "month", unitDisplay: "long" }).format(count));

const countryName = (code: string, language: string): string => {
  try {
    return new Intl.DisplayNames([localeOf(language)], { type: "region" }).of(code) ?? code;
  } catch {
    // Not a country that has a name
    return code;
  }
};

/** An address as it's written on an envelope. */
export const addressLines = (address: TAddress, language: string): string[] => {
  const { line1, line2, postal_code: postalCode, city, region, country = "" } = address;
  const isLast = POSTAL_CODE_LAST.has(country);
  const place = isLast
    ? [[city, region].filter(Boolean).join(", "), postalCode].filter(Boolean).join(" ")
    : [postalCode, city].filter(Boolean).join(" ");
  return [line1, line2, place, isLast ? "" : region, country && countryName(country, language)].filter(
    (line): line is string => Boolean(line)
  );
};
