/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useCallback } from "react";
// plane imports
import { useTranslation } from "@plane/i18n";
import type {
  TChartMeasure,
  TChartSplit,
  TDashboardChart,
  TDashboardItem,
  TDashboardReportChart,
  TReportBar,
} from "@plane/types";
// components
import { getIntlLocale, parseDay, useDuration } from "@/components/time-tracking/helper";
// hooks
import { useWorkspace } from "@/hooks/store/use-workspace";
// helpers
import { getDigits } from "@/helpers/currency.helper";
// local imports
import { MEASURES, getKinds } from "./measures";

const NOTHING = "–";

export const COLUMNS = 4;
export const MAX_CHARTS = 30;

export const isReportChart = (chart: TDashboardItem): chart is TDashboardReportChart => "report_id" in chart;

/** What a chart starts with. */
export const NEW_CHART: Omit<TDashboardChart, "id"> = {
  name: "",
  measure: "hours",
  split: "client",
  kind: "bars",
  width: 2,
};

export const getSplits = (measure: TChartMeasure): TChartSplit[] => {
  const { splits, isAlwaysSplit } = MEASURES[measure];
  return isAlwaysSplit ? splits : ["", ...splits];
};

/** The chart after a change, with the choices that don't fit anymore replaced by ones that do. */
export const changeChart = (chart: TDashboardChart, change: Partial<TDashboardChart>): TDashboardChart => {
  const next = { ...chart, ...change };
  const splits = getSplits(next.measure);
  if (!splits.includes(next.split)) next.split = splits[0];
  const kinds = getKinds(next.measure, next.split);
  if (!kinds.includes(next.kind)) next.kind = kinds[0];
  return next;
};

/** Put a chart before or after another one. */
export const moveChart = (charts: TDashboardItem[], id: string, targetId: string, side: "before" | "after") => {
  const chart = charts.find((item) => item.id === id);
  if (!chart || id === targetId) return charts;
  const rest = charts.filter((item) => item.id !== id);
  const target = rest.findIndex((item) => item.id === targetId);
  if (target < 0) return charts;
  const position = side === "before" ? target : target + 1;
  return [...rest.slice(0, position), chart, ...rest.slice(position)];
};

/** The words for what a chart counts. "This month" is only right when there's no other period. */
export const getCountKey = (measure: TChartMeasure, hasPeriod: boolean): string =>
  `dashboards.${hasPeriod && MEASURES[measure].isDated ? "in_period" : "measure"}.${measure}`;

/** The name someone gave a chart, or else what it counts. */
export const useChartTitle = () => {
  const { t } = useTranslation();
  return useCallback(
    ({ name, measure, split }: Pick<TDashboardChart, "name" | "measure" | "split">, hasPeriod = false) => {
      if (name.trim()) return name;
      const count = getCountKey(measure, hasPeriod);
      // The list is called what it counts
      if (!split || measure === "attention") return t(count);
      if (split === "week" || split === "month") return t(`dashboards.by_${split}.${measure}`);
      return t("dashboards.title_split", {
        // "Waiting for client by client" would read oddly
        measure: t(measure === "waiting" ? "dashboards.waiting_work" : count),
        split: t(`dashboards.by.${split}`),
      });
    },
    [t]
  );
};

/** Hours, money, a percentage or a plain number, in the reader's language. */
export const useChartValue = (measure: TChartMeasure) => {
  const { currentLocale } = useTranslation();
  const { currentWorkspace } = useWorkspace();
  const formatDuration = useDuration();
  const currency = currentWorkspace?.currency ?? "USD";
  const { unit } = MEASURES[measure];
  return useCallback(
    (value: number | null) => {
      if (value === null) return NOTHING;
      if (unit === "minutes") return formatDuration(value);
      const locale = getIntlLocale(currentLocale);
      if (unit === "percent")
        return new Intl.NumberFormat(locale, { style: "percent", maximumFractionDigits: 0 }).format(value / 100);
      return new Intl.NumberFormat(
        locale,
        // Cents matter for the price of one hour
        unit === "money"
          ? {
              style: "currency",
              currency,
              maximumFractionDigits: measure === "price_per_hour" ? getDigits(currency) : 0,
            }
          : {}
      ).format(value);
    },
    [measure, unit, formatDuration, currentLocale, currency]
  );
};

/** The same for tight spots: "10.5h" for 10h 30m, "$12K" for $12,345. */
export const useShortChartValue = (measure: TChartMeasure) => {
  const { currentLocale } = useTranslation();
  const formatValue = useChartValue(measure);
  const { currentWorkspace } = useWorkspace();
  const currency = currentWorkspace?.currency ?? "USD";
  const { unit } = MEASURES[measure];
  return useCallback(
    (value: number | null) => {
      if (value === null) return NOTHING;
      const locale = getIntlLocale(currentLocale);
      if (unit === "minutes" && (value === 0 || value >= 60))
        return new Intl.NumberFormat(locale, {
          style: "unit",
          unit: "hour",
          unitDisplay: "narrow",
          maximumFractionDigits: 1,
        }).format(value / 60);
      if (unit === "money" && Math.abs(value) >= 10000)
        return new Intl.NumberFormat(locale, {
          style: "currency",
          currency,
          notation: "compact",
          maximumFractionDigits: 0,
        }).format(value);
      return formatValue(value);
    },
    [unit, formatValue, currentLocale, currency]
  );
};

const MOST_NAMES = 3;

/** "Riverside, Harbor, Mill, and 2 others" */
export const useNamesText = () => {
  const { t, currentLocale } = useTranslation();
  return useCallback(
    (names: string[]) => {
      // One more name is as short as saying there's one more
      const shown = names.length > MOST_NAMES + 1 ? names.slice(0, MOST_NAMES) : names;
      const rest = names.length - shown.length;
      return new Intl.ListFormat(getIntlLocale(currentLocale)).format([
        ...shown,
        ...(rest > 0 ? [t("dashboards.others", { count: rest })] : []),
      ]);
    },
    [t, currentLocale]
  );
};

/** What to call a row: its name, its status or week, or what's missing when it has none. */
export const useRowLabel = (split: TChartSplit) => {
  const { t, currentLocale } = useTranslation();
  return useCallback(
    ({ key, name }: Pick<TReportBar, "key" | "name">) => {
      if (split === "week" || split === "month")
        return new Intl.DateTimeFormat(
          getIntlLocale(currentLocale),
          split === "week" ? { day: "numeric", month: "short" } : { month: "short", year: "numeric" }
        ).format(parseDay(String(key ?? "")));
      if (split === "status") return t(`project_overview.progress.${key}`);
      if (key) return name ?? "";
      if (split === "project") return t("budgets.list.no_project");
      return split === "person" ? t("dashboards.nobody") : t("time.report.no_client");
    },
    [split, t, currentLocale]
  );
};
