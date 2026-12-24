/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

// plane imports
import { useTranslation } from "@plane/i18n";
import type { TReportBar, TReportDefinition, TReportKey, TReportResult, TReportSource } from "@plane/types";
// components
import { BarsChart, DonutChart, LineChart, NumberChart } from "@/components/dashboards/charts";
import { OtherCurrencies } from "@/components/dashboards/other-currencies";
// local imports
import {
  getColumn,
  getField,
  isTimeGroup,
  useChartName,
  useFieldLabel,
  hasRecords,
  useKeyText,
  useNumberText,
  useShortNumberText,
} from "./helper";
import { ManyLinesChart, StackedBarsChart } from "./stacked-bars";

const CHARTS = { number: NumberChart, bars: BarsChart, donut: DonutChart, line: LineChart };

const MAX_BARS = 12;
// All the days of a month
const MAX_TIME_BARS = 31;
const NOTE = "text-body-xs-regular text-tertiary";

type Props = {
  source: TReportSource;
  definition: Pick<TReportDefinition, "chart" | "groups">;
  result: Pick<TReportResult, "chart">;
  /** Look at what's behind a bar, a slice or a point */
  onPick?: (keys: TReportKey[], names: string[], column: string) => void;
  /** The same row in the period it's compared with */
  getBefore?: (row: TReportBar, index: number) => number | null | undefined;
};

/** The picture itself, without a frame. */
export function ReportPicture(props: Props) {
  const { source, definition, result, getBefore } = props;
  // hooks
  const { t } = useTranslation();
  const getNumberText = useNumberText();
  const getShortNumberText = useShortNumberText();
  const getKeyText = useKeyText();
  const getFieldLabel = useFieldLabel();
  // derived values
  const { groups, chart } = definition;
  const { chart: data } = result;
  if (!data || !chart.column || chart.kind === "table") return null;
  if (data.is_too_long) return <p className={NOTE}>{t("dashboards.too_long")}</p>;

  const column = chart.column;
  const onPick = hasRecords(column) ? props.onPick : undefined;
  const { kind = "count", is_share: isShare } = getColumn(source, column) ?? {};
  const isOverTime = isTimeGroup(groups[0]);
  // Without a split each bar is a record, which has its name along
  const [first, second] = groups.map((group) => getField(source, group));
  const getName = (field: typeof first | undefined, row: TReportBar, isShort = false) =>
    field ? getKeyText(field, row.key, row.name, isShort) : (row.name ?? "");
  const formatValue = (value: number | null) => getNumberText(kind, value);
  const formatShortValue = (value: number | null) => getShortNumberText(kind, value);

  const renderChart = () => {
    if (chart.kind === "stacked" || (chart.kind === "line" && second)) {
      const Chart = chart.kind === "stacked" ? StackedBarsChart : ManyLinesChart;
      return (
        <Chart
          rows={data.rows}
          rest={data.rest}
          isOverTime={isOverTime}
          isShare={isShare}
          formatValue={formatValue}
          getLabel={(row, isShort) => getName(first, row, isShort)}
          getPartLabel={(part) => getName(second, part)}
          onPick={
            onPick &&
            ((row, part) =>
              onPick(
                part ? [row.key, part.key] : [row.key],
                [getName(first, row), ...(part ? [getName(second, part)] : [])],
                column
              ))
          }
        />
      );
    }
    const Chart = CHARTS[chart.kind as keyof typeof CHARTS];
    return (
      <Chart
        data={data}
        formatValue={formatValue}
        formatShortValue={formatShortValue}
        getLabel={(row) => getName(first, row)}
        getShortLabel={(row) => getName(first, row, true)}
        getBefore={getBefore}
        maxBars={isOverTime ? MAX_TIME_BARS : MAX_BARS}
        isOverTime={isOverTime}
        isShare={isShare}
        onPick={onPick && ((row) => onPick([row.key], [getName(first, row)], column))}
        total={onPick && { label: getFieldLabel(column), onPick: () => onPick([], [], column) }}
      />
    );
  };

  const isEmpty = chart.kind !== "number" && data.rows.every(({ value }) => !value);
  return (
    <>
      {isEmpty ? <p className={NOTE}>{t("dashboards.nothing")}</p> : renderChart()}
      <OtherCurrencies others={data.others} />
    </>
  );
}

/** A report as a picture. The table below it has the same numbers. */
export function ReportChart(props: Props) {
  const { definition, result } = props;
  // hooks
  const getFieldLabel = useFieldLabel();
  const getChartName = useChartName();
  // derived values
  const { chart } = definition;
  if (!result.chart || !chart.column) return null;

  return (
    <section className="@container flex flex-col gap-4 rounded-lg border border-subtle bg-surface-1 p-4">
      <h2 className="text-body-sm-semibold text-primary">
        {chart.kind === "number" ? getFieldLabel(chart.column) : getChartName(definition)}
      </h2>
      <ReportPicture {...props} />
    </section>
  );
}
