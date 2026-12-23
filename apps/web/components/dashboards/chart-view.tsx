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
import type { TDashboardChart } from "@plane/types";
import { cn } from "@plane/utils";
// hooks
import { useChartData } from "@/hooks/use-dashboards";
// local imports
import { BarsChart, DonutChart, LineChart, NumberChart, OtherCurrencies } from "./charts";

const CHARTS = { number: NumberChart, bars: BarsChart, donut: DonutChart, line: LineChart };

/** The inside of a chart, with its numbers loaded. */
export const ChartView = observer(function ChartView(props: { workspaceSlug: string; chart: TDashboardChart }) {
  const { workspaceSlug, chart } = props;
  // hooks
  const { data, error, mutate, isHidden } = useChartData(workspaceSlug, chart.measure, chart.split);
  const { t } = useTranslation();
  const Chart = CHARTS[chart.kind];

  if (isHidden) return <p className="text-body-xs-regular text-tertiary">{t("budgets.no_amounts")}</p>;
  if (data) {
    // A number says something at zero too
    const isEmpty = chart.kind !== "number" && data.rows.every(({ value }) => !value);
    return isEmpty ? (
      <p className="text-body-xs-regular text-tertiary">{t("dashboards.nothing")}</p>
    ) : (
      <>
        <Chart chart={chart} data={data} />
        {/* The number shows them right below the total */}
        {chart.kind !== "number" && <OtherCurrencies data={data} />}
      </>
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
