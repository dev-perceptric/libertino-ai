/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useCallback } from "react";
// plane imports
import { useTranslation } from "@plane/i18n";
import type { TAIAdminSettings, TAIError, TAIFeature } from "@plane/types";
// components
import { getIntlLocale, parseDay, toPayloadDate } from "@/components/time-tracking/helper";

export const AI_FEATURES: readonly TAIFeature[] = ["writing", "summary", "updates", "work_items"];

const CENT = 0.01;

/** The services throw what the server answered. */
export const toAIError = (error: unknown): TAIError => (error && typeof error === "object" ? error : {});

/** A key that works on its own: one's saved here, or the server's still fits the picked provider. */
export const hasWorkingKey = (settings: TAIAdminSettings): boolean =>
  settings.uses_server_key ? settings.server_provider === settings.provider : settings.has_key;

const PRICE_FIELDS = ["quick_input_price", "quick_output_price", "strong_input_price", "strong_output_price"] as const;

/** AI can't be on without all of this. Without prices the monthly limit couldn't stop anything. */
export const isReady = (settings: TAIAdminSettings): boolean =>
  hasWorkingKey(settings) &&
  !!settings.quick_model &&
  !!settings.strong_model &&
  PRICE_FIELDS.every((field) => settings[field] !== null) &&
  Number(settings.monthly_limit) > 0;

/** "2.5" for "2.5000", and "2,5" typed by someone who writes numbers that way. */
export const parseAmount = (value: string): number | undefined => {
  const text = value.trim().replace(",", ".");
  const amount = Number(text);
  return text && Number.isFinite(amount) && amount >= 0 ? amount : undefined;
};

export const showAmount = (value: string | null): string => (value === null ? "" : String(Number(value)));

/** US dollars in the reader's language. A cost below a cent says so, since it isn't nothing. */
export const useDollars = (): ((amount: string | number) => string) => {
  const { currentLocale } = useTranslation();
  return useCallback(
    (amount) => {
      const value = Number(amount);
      const format = new Intl.NumberFormat(getIntlLocale(currentLocale), { style: "currency", currency: "USD" });
      return value > 0 && value < CENT ? `< ${format.format(CENT)}` : format.format(value);
    },
    [currentLocale]
  );
};

/** The first day of the month after this one. */
export const nextMonth = (month: string): string => {
  const day = parseDay(month);
  return toPayloadDate(new Date(day.getFullYear(), day.getMonth() + 1, 1));
};
