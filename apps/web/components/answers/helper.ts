/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useCallback, useMemo } from "react";
// plane imports
import { useTranslation } from "@plane/i18n";
import type {
  TAmount,
  TAnswerCell,
  TAnswerColumn,
  TAnswerColumnKind,
  TAnswerKey,
  TAnswerNote,
  TAnswerText,
} from "@plane/types";
// components
import { useMoney } from "@/components/budgets/helper";
import { useNamesText } from "@/components/dashboards/helper";
import { NOTHING, useDayText, useNumberText } from "@/components/reports/helper";
import { useAmounts, useDuration } from "@/components/time-tracking/helper";

export const getAnswerUrl = (workspaceSlug: string, key: TAnswerKey): string =>
  `/${workspaceSlug}/reports/answers/${key}/`;

export const isAmount = (value: unknown): value is TAmount =>
  typeof value === "object" && value !== null && "amount" in value && "currency" in value;

// What the numbers and days in a sentence are. The rest is a count or a name
const DURATIONS = new Set(["hours", "over_hours", "free_hours", "most", "billed", "room", "minutes"]);
const DAYS = new Set(["date", "first", "last"]);

const isNames = (value: unknown): value is string[] =>
  Array.isArray(value) && value.every((item) => typeof item === "string");

/** Writes the parts of a sentence in the reader's language. */
const useParams = () => {
  const formatDuration = useDuration();
  const formatAmounts = useAmounts();
  const getDayText = useDayText();
  const formatMoney = useMoney();
  const getNamesText = useNamesText();
  return useCallback(
    ({ params }: TAnswerText): Record<string, string | number> =>
      Object.fromEntries(
        Object.entries(params).map(([key, value]) => {
          if (isNames(value)) return [key, getNamesText(value)];
          if (typeof value === "object") {
            const [first, ...others] = Array.isArray(value) ? value : [value];
            // "You spent $0.00" still needs its zero
            return [key, formatAmounts([first, ...others]) || formatMoney(first.amount, first.currency)];
          }
          if (typeof value === "number") return [key, DURATIONS.has(key) ? formatDuration(value) : value];
          return [key, DAYS.has(key) ? getDayText(value) : value];
        })
      ),
    [formatAmounts, formatDuration, formatMoney, getDayText, getNamesText]
  );
};

/** The sentence and the notes of an answer. */
export const useAnswerTexts = () => {
  const { t } = useTranslation();
  const getParams = useParams();
  return useMemo(
    () => ({
      getSentence: (sentence: TAnswerText): string => t(`answers.sentence.${sentence.key}`, getParams(sentence)),
      getNote: (note: TAnswerNote): { text: string; action: string } => {
        const params = getParams(note);
        const words = { ...params, hours: params.minutes ?? params.hours };
        return { text: t(`answers.note.${note.key}`, words), action: t(`answers.note_action.${note.key}`, words) };
      },
    }),
    [getParams, t]
  );
};

/** What's in a cell of the table. */
export const useAnswerCell = () => {
  const { t } = useTranslation();
  const getNumberText = useNumberText();
  const formatDuration = useDuration();
  const formatMoney = useMoney();
  const getDayText = useDayText();
  return useCallback(
    (kind: TAnswerColumnKind, value: TAnswerCell): string => {
      if (value === null || value === undefined || value === "") return NOTHING;
      if (isAmount(value)) return formatMoney(value.amount, value.currency);
      const texts: Record<TAnswerColumnKind, () => string> = {
        text: () => String(value),
        minutes: () => formatDuration(Number(value)),
        number: () => getNumberText("count", Number(value)),
        percent: () => getNumberText("share", Number(value) / 100),
        date: () => getDayText(String(value)),
        money: () => String(value),
        code: () => t(`answers.reason.${value}`),
      };
      return texts[kind]();
    },
    [formatDuration, formatMoney, getDayText, getNumberText, t]
  );
};

const NUMBERS: ReadonlySet<TAnswerColumnKind> = new Set(["minutes", "number", "percent", "money"]);

export const isNumberColumn = ({ kind }: TAnswerColumn): boolean => NUMBERS.has(kind);

/** The words of the file, which the server writes in the reader's language. */
export const useAnswerWords = () => {
  const { t } = useTranslation();
  return useCallback(
    (columns: TAnswerColumn[]): Record<string, string> => ({
      total: t("answers.total"),
      currency: t("answers.currency"),
      ...Object.fromEntries(columns.map(({ key }) => [key, t(`answers.column.${key}`)])),
      "column.total": t("answers.column.total"),
      ...Object.fromEntries(["over", "nearly", "past_end"].map((key) => [`reason.${key}`, t(`answers.reason.${key}`)])),
      ...Object.fromEntries(
        ["address", "recipient", "currencies"].map((key) => [`problem.${key}`, t(`answers.reason.${key}`)])
      ),
    }),
    [t]
  );
};
