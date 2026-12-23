/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { observer } from "mobx-react";
// plane imports
import { Button } from "@makeplane/propel/components/button";
import { Loader } from "@plane/blocks/skeleton";
import { useTranslation } from "@plane/i18n";
import type { TDashboardChart, TReportBar, TReportPage } from "@plane/types";
import { cn } from "@plane/utils";
// hooks
import { useChartData } from "@/hooks/use-dashboards";
// local imports
import { BarsChart, DonutChart, LineChart, NumberChart, REST_COLOR } from "./charts";
import { CompareNote, IgnoredNote } from "./compare-note";
import { useChartValue, useRowLabel, useShortChartValue } from "./helper";
import { OtherCurrencies } from "./other-currencies";

const CHARTS = { number: NumberChart, bars: BarsChart, donut: DonutChart, line: LineChart };

// A quarter can touch this many
const MAX_WEEKS = 14;

// The same as the progress bar on a project's overview
const STATUS_COLORS: Record<string, string> = {
  todo: "text-placeholder",
  started: "text-[color:var(--background-color-info-primary)]",
  waiting: "text-[color:var(--background-color-warning-primary)]",
};
const getStatusColor = ({ key }: Pick<TReportBar, "key">) => STATUS_COLORS[String(key)] ?? REST_COLOR;

/** The inside of a chart, with its numbers loaded. */
export const ChartView = observer(function ChartView(props: {
  workspaceSlug: string;
  chart: TDashboardChart;
  /** The period and filters of the whole dashboard */
  choices: TReportPage;
}) {
  const { workspaceSlug, chart, choices } = props;
  // hooks
  const { data, error, mutate, isHidden } = useChartData(workspaceSlug, chart.measure, chart.split, choices);
  const { t } = useTranslation();
  const formatValue = useChartValue(chart.measure);
  const formatShortValue = useShortChartValue(chart.measure);
  const getLabel = useRowLabel(chart.split);
  const Chart = CHARTS[chart.kind];

  if (isHidden) return <p className="text-body-xs-regular text-tertiary">{t("budgets.no_amounts")}</p>;
  if (data) {
    // A number says something at zero too
    const isEmpty = chart.kind !== "number" && data.rows.every(({ value }) => !value);
    const { compare } = data;
    // Weeks never match, so the first one goes with the first one
    const getBefore = ({ key }: TReportBar, index: number) =>
      (chart.split === "week" ? compare?.rows[index] : compare?.rows.find((row) => row.key === key))?.value;
    return (
      <>
        {isEmpty ? (
          <p className="text-body-xs-regular text-tertiary">{t("dashboards.nothing")}</p>
        ) : (
          <Chart
            data={data}
            formatValue={formatValue}
            formatShortValue={formatShortValue}
            getLabel={getLabel}
            getColor={chart.split === "status" ? getStatusColor : undefined}
            getBefore={compare && getBefore}
            isOverTime={chart.split === "week"}
            maxBars={chart.split === "week" ? MAX_WEEKS : undefined}
          />
        )}
        <OtherCurrencies others={data.others} />
        {compare && (
          <CompareNote
            total={data.total}
            before={compare}
            isDrawn={!isEmpty && (chart.kind === "bars" || chart.kind === "line")}
            formatValue={formatValue}
          />
        )}
        <IgnoredNote ignored={data.ignored} />
      </>
    );
  }
  if (error)
    return (
      <div className="flex flex-wrap items-center gap-2 text-body-xs-regular text-tertiary">
        {error.error ?? t("client_portal.common.load_failed")}
        {!error.error && (
          <Button
            variant="secondary"
            size="sm"
            stretch="auto"
            label={t("client_portal.common.retry")}
            onClick={() => void mutate()}
          />
        )}
      </div>
    );
  return (
    <Loader className={cn("w-full", chart.kind === "number" ? "max-w-24" : "")}>
      <Loader.Item height={chart.kind === "number" ? "32px" : "128px"} width="100%" />
    </Loader>
  );
});
