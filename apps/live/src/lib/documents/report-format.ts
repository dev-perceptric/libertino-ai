/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { z } from "zod";
import { documentLanguage, formatFor, LANGUAGES } from "./format";
import { formatHours, formatPercent } from "./invoice-format";
import { currencySchema, daySchema, decimalSchema } from "./types";

export const amountSchema = z.strictObject({ currency: currencySchema, amount: decimalSchema });

/** What a cell holds: words, a day, a number, or an amount for each currency. */
export const cellSchema = z.union([z.string(), z.number(), z.array(amountSchema), z.null()]);

export const KINDS = ["text", "date", "time", "minutes", "number", "share", "money"] as const;
export const TIME_UNITS = ["day", "week", "month", "quarter", "year"] as const;

export const columnSchema = z.strictObject({
  label: z.string(),
  kind: z.enum(KINDS),
  /** Of a column of kind time */
  unit: z.enum(TIME_UNITS).optional(),
});

export type TCell = z.infer<typeof cellSchema>;
export type TReportColumn = z.infer<typeof columnSchema>;
export type TNumberKind = Extract<TReportColumn["kind"], "minutes" | "number" | "share" | "money">;

const MONTHS_IN_QUARTER = 3;

export const isNumber = ({ kind }: TReportColumn): boolean => !["text", "date", "time"].includes(kind);

/** "December 2026", "Q4 2026" or "Dec 7, 2026", for the first day of what it stands for. */
export const formatTime = (iso: string, unit: TReportColumn["unit"], language: string): string => {
  if (!daySchema.safeParse(iso).success) return iso;
  const day = new Date(`${iso}T00:00:00Z`);
  if (unit === "quarter") return `Q${Math.floor(day.getUTCMonth() / MONTHS_IN_QUARTER) + 1} ${day.getUTCFullYear()}`;
  if (unit === "year") return String(day.getUTCFullYear());
  const style: Intl.DateTimeFormatOptions =
    unit === "month" ? { month: "long", year: "numeric" } : { dateStyle: "medium" };
  const locale = LANGUAGES[documentLanguage(language)];
  return new Intl.DateTimeFormat(locale, { ...style, timeZone: "UTC" }).format(day).replaceAll("\u202F", "\u00A0");
};

/** A number of a chart, where an amount is in one currency. */
export const formatNumber = (value: number | null, kind: TNumberKind, language: string, currency?: string): string => {
  if (value === null) return "";
  if (kind === "minutes") return formatHours(value, language);
  if (kind === "share") return formatPercent(String(Math.round(value * 1000) / 10), language);
  const format = formatFor(language);
  return kind === "money" && currency ? format.money(value.toFixed(2), currency) : format.number(String(value));
};

const MINUTES_IN_HOUR = 60;

/** "27:05", for a table without room for "27 hr 5 min". */
const shortHours = (minutes: number): string =>
  `${Math.floor(minutes / MINUTES_IN_HOUR)}:${String(minutes % MINUTES_IN_HOUR).padStart(2, "0")}`;

export const formatCell = (value: TCell, { kind, unit }: TReportColumn, language: string, isNarrow = false): string => {
  if (isNarrow && kind === "minutes" && typeof value === "number") return shortHours(value);
  if (value === null) return "";
  // A word can stand anywhere, such as the one for none
  if (typeof value === "string") return kind === "date" || kind === "time" ? formatTime(value, unit, language) : value;
  if (typeof value === "number") return formatNumber(value, kind as TNumberKind, language);
  return value.map(({ amount, currency }) => formatFor(language).money(amount, currency)).join("\n");
};
