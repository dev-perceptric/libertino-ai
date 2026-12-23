/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

/** The app's 22 languages, with the code `Intl` knows them by. */
export const LANGUAGES = {
  en: "en",
  fr: "fr",
  es: "es",
  ja: "ja",
  "zh-CN": "zh-CN",
  "zh-TW": "zh-TW",
  ru: "ru",
  it: "it",
  cs: "cs",
  sk: "sk",
  de: "de",
  ua: "uk",
  pl: "pl",
  ko: "ko",
  "pt-BR": "pt-BR",
  id: "id",
  ro: "ro",
  "vi-VN": "vi-VN",
  "tr-TR": "tr-TR",
  "ka-ge": "ka",
  nl: "nl",
  bg: "bg",
} as const;

export type TDocumentLanguage = keyof typeof LANGUAGES;

export const documentLanguage = (language: string): TDocumentLanguage =>
  Object.hasOwn(LANGUAGES, language) ? (language as TDocumentLanguage) : "en";

export type TFormat = {
  money(amount: string, currency: string): string;
  number(value: string): string;
  /** The day in `iso`, whatever the time zone */
  date(iso: string): string;
};

// No font has the narrow space, and only the Japanese one has the wide yen: a line could end after it
const clean = (text: string): string => text.replaceAll("\u202F", "\u00A0").replaceAll("\uFFE5", "\u00A5");

// A decimal as text keeps every digit, a number loses cents in large amounts
const decimal = (value: string) => value as Intl.StringNumericLiteral;

export const formatFor = (language: string): TFormat => {
  const locale = LANGUAGES[documentLanguage(language)];
  return {
    money: (amount, currency) =>
      clean(new Intl.NumberFormat(locale, { style: "currency", currency }).format(decimal(amount))),
    number: (value) => clean(new Intl.NumberFormat(locale, { maximumFractionDigits: 4 }).format(decimal(value))),
    date: (iso) =>
      clean(
        new Intl.DateTimeFormat(locale, { dateStyle: "long", timeZone: "UTC" }).format(
          new Date(`${iso.slice(0, 10)}T00:00:00Z`)
        )
      ),
  };
};
