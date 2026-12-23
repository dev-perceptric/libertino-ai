/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useCallback } from "react";
// plane imports
import { useTranslation } from "@plane/i18n";
import type {
  TChartKind,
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

const NOTHING = "–";

export const COLUMNS = 4;
export const MAX_CHARTS = 30;

export const MEASURES: TChartMeasure[] = ["open", "waiting", "late", "done", "hours", "worth"];

export const isReportChart = (chart: TDashboardItem): chart is TDashboardReportChart => "report_id" in chart;

/** What a chart starts with. */
export const NEW_CHART: Omit<TDashboardChart, "id"> = {
  name: "",
  measure: "hours",
  split: "client",
  kind: "bars",
  width: 2,
};

/** What a count can be split by. The server refuses the rest. */
export const getSplits = (measure: TChartMeasure): TChartSplit[] => [
  "",
  "client",
  "person",
  "project",
  ...(measure === "open" ? (["status"] as const) : []),
  ...(measure === "done" || measure === "hours" || measure === "worth" ? (["week"] as const) : []),
];

export const getKinds = (split: TChartSplit): TChartKind[] => {
  if (!split) return ["number"];
  return split === "week" ? ["line", "bars"] : ["bars", "donut"];
};

/** The chart after a change, with the choices that don't fit anymore replaced by ones that do. */
export const changeChart = (chart: TDashboardChart, change: Partial<TDashboardChart>): TDashboardChart => {
  const next = { ...chart, ...change };
  if (!getSplits(next.measure).includes(next.split)) next.split = "";
  const kinds = getKinds(next.split);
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

// These count this month, unless the whole dashboard has a period
const DATED = new Set<TChartMeasure>(["done", "hours", "worth"]);

/** The name someone gave a chart, or else what it counts. */
export const useChartTitle = () => {
  const { t } = useTranslation();
  return useCallback(
    ({ name, measure, split }: Pick<TDashboardChart, "name" | "measure" | "split">, hasPeriod = false) => {
      if (name.trim()) return name;
      const count = `dashboards.${hasPeriod && DATED.has(measure) ? "in_period" : "measure"}.${measure}`;
      if (!split) return t(count);
      if (split === "week") return t(`dashboards.by_week.${measure}`);
      return t("dashboards.title_split", {
        // "Waiting for client by client" would read oddly
        measure: t(measure === "waiting" ? "dashboards.waiting_work" : count),
        split: t(`dashboards.by.${split}`),
      });
    },
    [t]
  );
};

/** Hours, money or a plain number, in the reader's language. */
export const useChartValue = (measure: TChartMeasure) => {
  const { currentLocale } = useTranslation();
  const { currentWorkspace } = useWorkspace();
  const formatDuration = useDuration();
  const currency = currentWorkspace?.currency ?? "USD";
  return useCallback(
    (value: number | null) => {
      if (value === null) return NOTHING;
      if (measure === "hours") return formatDuration(value);
      return new Intl.NumberFormat(
        getIntlLocale(currentLocale),
        measure === "worth" ? { style: "currency", currency, maximumFractionDigits: 0 } : {}
      ).format(value);
    },
    [measure, formatDuration, currentLocale, currency]
  );
};

/** The same for tight spots: "10.5h" for 10h 30m, "$12K" for $12,345. */
export const useShortChartValue = (measure: TChartMeasure) => {
  const { currentLocale } = useTranslation();
  const formatValue = useChartValue(measure);
  const { currentWorkspace } = useWorkspace();
  const currency = currentWorkspace?.currency ?? "USD";
  return useCallback(
    (value: number | null) => {
      if (value === null) return NOTHING;
      const locale = getIntlLocale(currentLocale);
      if (measure === "hours" && (value === 0 || value >= 60))
        return new Intl.NumberFormat(locale, {
          style: "unit",
          unit: "hour",
          unitDisplay: "narrow",
          maximumFractionDigits: 1,
        }).format(value / 60);
      if (measure === "worth" && value >= 10000)
        return new Intl.NumberFormat(locale, {
          style: "currency",
          currency,
          notation: "compact",
          maximumFractionDigits: 0,
        }).format(value);
      return formatValue(value);
    },
    [measure, formatValue, currentLocale, currency]
  );
};

/** What to call a row: its name, its status or week, or what's missing when it has none. */
export const useRowLabel = (split: TChartSplit) => {
  const { t, currentLocale } = useTranslation();
  return useCallback(
    ({ key, name }: Pick<TReportBar, "key" | "name">) => {
      if (split === "week")
        return new Intl.DateTimeFormat(getIntlLocale(currentLocale), { day: "numeric", month: "short" }).format(
          parseDay(String(key ?? ""))
        );
      if (split === "status") return t(`project_overview.progress.${key}`);
      if (key) return name ?? "";
      return split === "person" ? t("dashboards.nobody") : t("time.report.no_client");
    },
    [split, t, currentLocale]
  );
};
