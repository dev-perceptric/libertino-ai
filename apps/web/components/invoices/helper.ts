/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useCallback, useMemo, useState } from "react";
// plane imports
import { setToast } from "@plane/blocks/toast";
import { useTranslation } from "@plane/i18n";
import type { TBillingAddress, TInvoiceProblem, TPriceUnit } from "@plane/types";
// components
import { getIntlLocale, parseDay } from "@/components/time-tracking/helper";
// helpers
import { saveFile } from "@/helpers/save-file.helper";

export const MINUTES_IN_HOUR = 60;

// Where the postal code goes behind the city and its region. The PDF has the same list
const POSTAL_CODE_LAST: ReadonlySet<string> = new Set(["AU", "CA", "GB", "IE", "IN", "NZ", "SG", "US", "ZA"]);

/** "21%", or "21 %" in a language that writes it like that. */
export const usePercent = () => {
  const { currentLocale } = useTranslation();
  return useCallback(
    (percent: string | number) =>
      new Intl.NumberFormat(getIntlLocale(currentLocale), { style: "percent", maximumFractionDigits: 3 }).format(
        Number(percent) / 100
      ),
    [currentLocale]
  );
};

/** "December 2026" */
export const useMonth = () => {
  const { currentLocale } = useTranslation();
  return useCallback(
    (day: string) =>
      new Intl.DateTimeFormat(getIntlLocale(currentLocale), { month: "long", year: "numeric" }).format(parseDay(day)),
    [currentLocale]
  );
};

const UNITS: ReadonlySet<string> = new Set(["hour", "day", "minute"]);

type TWorked = { quantity: string | null; unit: TPriceUnit | ""; minutes: number };

/**
 * "11 hr 5 min", "2 days" or "3". Decimals of an hour would be rounded, and then the amount doesn't add up.
 * A line without one price for all of it still says how many hours are on it.
 */
export const useQuantity = () => {
  const { currentLocale } = useTranslation();
  return useMemo(() => {
    const locale = getIntlLocale(currentLocale);
    const format = (quantity: number, unit: TPriceUnit | "minute" | "") =>
      new Intl.NumberFormat(locale, {
        maximumFractionDigits: 2,
        ...(UNITS.has(unit) ? { style: "unit", unit, unitDisplay: "short" } : {}),
      }).format(quantity);
    const formatHours = (minutes: number): string => {
      const [hours, rest] = [Math.floor(minutes / MINUTES_IN_HOUR), minutes % MINUTES_IN_HOUR];
      return [hours || !rest ? format(hours, "hour") : "", rest ? format(rest, "minute") : ""]
        .filter(Boolean)
        .join(" ");
    };
    return {
      formatHours,
      formatQuantity: ({ quantity, unit, minutes }: TWorked): string => {
        // Hours someone typed have no minutes behind them
        if (minutes && (quantity === null || unit === "hour")) return formatHours(minutes);
        return quantity === null ? "" : format(Number(quantity), unit);
      },
    };
  }, [currentLocale]);
};

/** An address as it's written on an envelope. */
export const getAddressLines = (address: TBillingAddress, getCountryName: (code: string) => string): string[] => {
  const { line1, line2, postal_code, city, region, country } = address;
  const isLast = POSTAL_CODE_LAST.has(country);
  const place = isLast
    ? [[city, region].filter(Boolean).join(", "), postal_code].filter(Boolean).join(" ")
    : [postal_code, city].filter(Boolean).join(" ");
  return [line1, line2, place, isLast ? "" : region, country && getCountryName(country)].filter(Boolean);
};

/** Gets a PDF and saves it. The reason is on screen when it doesn't work. */
export const usePdf = (load: () => Promise<Blob>, name: string) => {
  // states
  const [isLoading, setIsLoading] = useState(false);
  // hooks
  const { t } = useTranslation();

  const download = async () => {
    setIsLoading(true);
    try {
      saveFile(await load(), `${name}.pdf`);
    } catch (error) {
      const { error: message } = (error ?? {}) as TInvoiceProblem;
      setToast({
        type: "error",
        title: t("invoices.pdf.failed"),
        message: message ?? t("client_portal.common.try_again"),
      });
    }
    setIsLoading(false);
  };

  return { isLoading, download };
};

/** What the server said about a change that wasn't saved. */
export const useShowProblem = () => {
  const { t } = useTranslation();
  return useCallback(
    (problem: unknown, title?: string) => {
      const { error, code } = (problem ?? {}) as TInvoiceProblem;
      if (code === "changed")
        setToast({ type: "info", title: t("invoices.failed"), message: t("invoices.changed_by_other") });
      else
        setToast({
          type: "error",
          title: title ?? t("invoices.failed"),
          message: error ?? t("client_portal.common.try_again"),
        });
    },
    [t]
  );
};
