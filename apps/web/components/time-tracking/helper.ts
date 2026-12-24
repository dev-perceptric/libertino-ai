/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useCallback, useMemo } from "react";
import { sortBy } from "lodash-es";
// plane imports
import { setToast } from "@plane/blocks/toast";
import { useTranslation } from "@plane/i18n";
import type { TAmount, TTimeLock, TTimer, TUsedUpConflict } from "@plane/types";
import { getDate, renderFormattedPayloadDate } from "@plane/utils";
// helpers
import { formatCurrency, getDigits } from "@/helpers/currency.helper";
// hooks
import { useWorkspace } from "@/hooks/store/use-workspace";
// local imports
import { splitDuration } from "./duration";

export const MAX_MINUTES = 24 * 60;

/** Intl knows Ukrainian as "uk"; the app stores it as "ua" */
export const getIntlLocale = (locale: string) => (locale === "ua" ? "uk" : locale);

export const toPayloadDate = (date: Date) => renderFormattedPayloadDate(date) ?? "";

/** The day in the reader's own timezone, for a moment the server sent. */
export const dayOf = (moment: string) => toPayloadDate(new Date(moment));

export const today = () => toPayloadDate(new Date());

export const parseDay = (day: string) => getDate(day) ?? new Date();

/** Hours and minutes in the reader's language, such as "2h 30m". */
export const useDuration = () => {
  const { t } = useTranslation();
  return useCallback(
    (total: number) => {
      const { sign, hours, minutes } = splitDuration(total);
      if (hours === 0) return sign + t("time.duration.minutes", { minutes });
      if (minutes === 0) return sign + t("time.duration.hours", { hours });
      return sign + t("time.duration.both", { hours, minutes });
    },
    [t]
  );
};

/** The time of a moment on the reader's own clock, such as "9:02". */
export const useClock = () => {
  const { currentLocale } = useTranslation();
  return useMemo(() => {
    const clock = new Intl.DateTimeFormat(getIntlLocale(currentLocale), { timeStyle: "short" });
    return (moment: string) => clock.format(new Date(moment));
  }, [currentLocale]);
};

const PERIOD_FORMATS: Record<NonNullable<TTimeLock["params"]["every"]>, Intl.DateTimeFormatOptions> = {
  week: { month: "long", day: "numeric", year: "numeric" },
  month: { month: "long", year: "numeric" },
  quarter: { month: "long", year: "numeric" },
  year: { year: "numeric" },
};

/** Why hours stay as they are, and what the reader can do about it. */
export const useLockWords = () => {
  const { t, currentLocale } = useTranslation();
  return useCallback(
    ({ text, opens, text_key, opens_key, params }: TTimeLock) => {
      const locale = getIntlLocale(currentLocale);
      const { name, number, date, first, last, every } = params;
      const period =
        first && last && every
          ? new Intl.DateTimeFormat(locale, PERIOD_FORMATS[every]).formatRange(parseDay(first), parseDay(last))
          : "";
      const words = {
        name,
        number,
        date: date && new Intl.DateTimeFormat(locale, { month: "long", day: "numeric" }).format(parseDay(date)),
        // It starts the sentence
        period: period.charAt(0).toLocaleUpperCase(locale) + period.slice(1),
      };
      return { text: text_key ? t(text_key, words) : text, opens: opens_key ? t(opens_key, words) : opens };
    },
    [t, currentLocale]
  );
};

/** 00:42:17 */
export const formatClock = (seconds: number) =>
  [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, seconds % 60]
    .map((part) => String(part).padStart(2, "0"))
    .join(":");

/** At least a minute, because that's the shortest time that can be saved. */
export const toMinutes = (seconds: number) => Math.max(1, Math.round(seconds / 60));

/** The server's sentence. A field that wasn't right answers with a list for it. Undefined without a connection. */
export const getTimeError = (error: unknown): string | undefined => {
  if (typeof error !== "object" || error === null) return undefined;
  if ("error" in error && typeof error.error === "string") return error.error;
  return Object.values(error)
    .flat()
    .find((text): text is string => typeof text === "string");
};

export const showTimeError = (title: string, error: unknown, fallback: string) =>
  setToast({ type: "error", title, message: getTimeError(error) ?? fallback });

/** The server says this when hours changed after someone opened them. */
export const isChanged = (error: unknown): boolean =>
  typeof error === "object" && error !== null && "code" in error && error.code === "changed";

export const isUsedUp = (error: unknown): error is TUsedUpConflict =>
  typeof error === "object" && error !== null && "code" in error && error.code === "used_up";

/** Hours the way they're typed: "1:30". Empty for nothing. */
export const toHoursText = (minutes: number | null | undefined) =>
  minutes ? `${Math.floor(minutes / 60)}:${String(minutes % 60).padStart(2, "0")}` : "";

/** What a timer is for: its work item, the note, or just the project. Empty when nobody said. */
export const getTimerName = (timer: Pick<TTimer, "key" | "name" | "note" | "project_name">) =>
  timer.key ? `${timer.key} ${timer.name}` : timer.note || timer.project_name || "";

/** What an entry was for. Without a work item its note says it. Empty when there's nothing. */
export const getEntryName = (entry: { work_item: string; note: string }) => entry.work_item || entry.note;

/** One amount per currency. Different currencies are never added up. */
export const sumAmounts = (amounts: (TAmount | null | undefined)[]): TAmount[] => {
  const totals = new Map<string, number>();
  for (const item of amounts)
    if (item) totals.set(item.currency, (totals.get(item.currency) ?? 0) + Number(item.amount));
  return [...totals].map(([currency, total]) => ({ currency, amount: total.toFixed(getDigits(currency)) }));
};

/** "€300.00 + $1,200.00" in the reader's language, with the workspace's own currency first. Nothing without an amount. */
export const useAmounts = () => {
  const { currentLocale } = useTranslation();
  const { currentWorkspace } = useWorkspace();
  const own = currentWorkspace?.currency;
  return useCallback(
    (amounts: TAmount[]) =>
      sortBy(amounts, ({ currency }) => currency !== own, "currency")
        .filter(({ amount }) => Number(amount))
        .map(({ currency, amount }) => formatCurrency(amount, currency, getIntlLocale(currentLocale)))
        .join(" + "),
    [currentLocale, own]
  );
};
