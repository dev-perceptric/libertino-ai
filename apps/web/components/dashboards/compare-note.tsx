/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

// plane imports
import { useTranslation } from "@plane/i18n";
import type { TReportDays, TReportIgnored } from "@plane/types";
// components
import { useDaysText } from "@/components/reports/helper";
import { getIntlLocale } from "@/components/time-tracking/helper";

type Props = {
  total: number | null;
  before: TReportDays & { total: number | null };
  /** A share says what it was, because a percent of a percent only confuses */
  isShare?: boolean;
  /** The chart draws the other period lighter, so this says which one that is */
  isDrawn?: boolean;
  formatValue: (value: number | null) => string;
  /** Which number it's about, when a chart has more than one */
  label?: string;
};

/** How a chart compares with another period: "+12% from 40h, November 1 – 22, 2026". */
export function CompareNote(props: Props) {
  const { total, before, isShare = false, isDrawn = false, formatValue, label } = props;
  // hooks
  const { t, currentLocale } = useTranslation();
  const getDaysText = useDaysText();
  // derived values
  const values = { before: formatValue(before.total), days: getDaysText(before) };

  // Nobody could work it out, so there's nothing to compare
  if (before.total === null || (total === null && !isShare)) return null;

  const getText = () => {
    // Percentages of less than nothing only confuse
    if (isShare || Number(before.total) < 0 || Number(total) < 0) return t("dashboards.compare.was", values);
    if (!before.total) return t(total ? "dashboards.compare.new" : "dashboards.compare.nothing", values);
    const change = ((total ?? 0) - before.total) / before.total;
    if (!change) return t("dashboards.compare.same", values);
    const percent = new Intl.NumberFormat(getIntlLocale(currentLocale), {
      style: "percent",
      signDisplay: "exceptZero",
      maximumFractionDigits: Math.abs(change) < 0.01 ? 1 : 0,
    }).format(change);
    return t("dashboards.compare.change", { ...values, change: percent });
  };

  return (
    <p className="flex items-center gap-2 text-body-xs-regular text-tertiary">
      {isDrawn && <span aria-hidden className="h-1 w-4 shrink-0 rounded-xs bg-accent-primary/40" />}
      {label && <span className="font-medium">{label}</span>}
      {getText()}
    </p>
  );
}

/** What a chart can't follow of the period and filters on top. */
export function IgnoredNote(props: { ignored: TReportIgnored[] | undefined; isReport?: boolean }) {
  const { t } = useTranslation();
  // Nothing to compare when the period doesn't change it
  const shown = props.ignored?.filter((name) => name !== "compare" || !props.ignored?.includes("period"));

  return shown?.map((name) => (
    <p key={name} className="text-body-xs-regular text-tertiary">
      {t(
        props.isReport || name === "period" || name === "compare"
          ? `dashboards.ignored.${name}`
          : `dashboards.ignored_number.${name}`
      )}
    </p>
  ));
}
