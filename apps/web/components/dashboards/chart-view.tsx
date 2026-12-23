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
import type { TDashboardChart, TReportBar } from "@plane/types";
import { cn } from "@plane/utils";
// hooks
import { useChartData } from "@/hooks/use-dashboards";
// local imports
import { BarsChart, DonutChart, LineChart, NumberChart, REST_COLOR } from "./charts";
import { useChartValue, useRowLabel, useShortChartValue } from "./helper";

const CHARTS = { number: NumberChart, bars: BarsChart, donut: DonutChart, line: LineChart };

// The same as the progress bar on a project's overview
const STATUS_COLORS: Record<string, string> = {
  todo: "text-placeholder",
  started: "text-[color:var(--background-color-info-primary)]",
  waiting: "text-[color:var(--background-color-warning-primary)]",
};
const getStatusColor = ({ key }: Pick<TReportBar, "key">) => STATUS_COLORS[String(key)] ?? REST_COLOR;

/** The inside of a chart, with its numbers loaded. */
export const ChartView = observer(function ChartView(props: { workspaceSlug: string; chart: TDashboardChart }) {
  const { workspaceSlug, chart } = props;
  // hooks
  const { data, error, mutate, isHidden } = useChartData(workspaceSlug, chart.measure, chart.split);
  const { t } = useTranslation();
  const formatValue = useChartValue(chart.measure);
  const formatShortValue = useShortChartValue(chart.measure);
  const getLabel = useRowLabel(chart.split);
  const Chart = CHARTS[chart.kind];

  if (isHidden) return <p className="text-body-xs-regular text-tertiary">{t("dashboards.admins_only")}</p>;
  if (data) {
    // A number says something at zero too
    const isEmpty = chart.kind !== "number" && data.rows.every(({ value }) => !value);
    return isEmpty ? (
      <p className="text-body-xs-regular text-tertiary">{t("dashboards.nothing")}</p>
    ) : (
      <Chart
        data={data}
        formatValue={formatValue}
        formatShortValue={formatShortValue}
        getLabel={getLabel}
        getColor={chart.split === "status" ? getStatusColor : undefined}
      />
    );
  }
  if (error)
    return (
      <div className="flex flex-wrap items-center gap-2 text-body-xs-regular text-tertiary">
        {t("client_portal.common.load_failed")}
        <Button
          variant="secondary"
          size="sm"
          stretch="auto"
          label={t("client_portal.common.retry")}
          onClick={() => void mutate()}
        />
      </div>
    );
  return (
    <Loader className={cn("w-full", chart.kind === "number" ? "max-w-24" : "")}>
      <Loader.Item height={chart.kind === "number" ? "32px" : "128px"} width="100%" />
    </Loader>
  );
});
