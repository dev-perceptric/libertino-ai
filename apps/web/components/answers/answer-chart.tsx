/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

// plane imports
import { useTranslation } from "@plane/i18n";
import type { TAnswerChart, TReportBar } from "@plane/types";
// components
import { BarsChart } from "@/components/dashboards/charts";
import { OtherCurrencies } from "@/components/dashboards/other-currencies";
// local imports
import { useAnswerCell } from "./helper";

/** One bar says nothing that the sentence doesn't say */
const FEWEST_BARS = 2;
const MOST_BARS = 12;
const ROOM = "room";

/** The longest ones as bars. With working hours next to them, those are the thin line below each bar. */
export function AnswerChart(props: {
  chart: TAnswerChart;
  /** Missing when there's nothing behind these bars */
  onPick?: (key: string, name: string) => void;
}) {
  const { chart, onPick } = props;
  // hooks
  const { t } = useTranslation();
  const getCellText = useAnswerCell();
  // derived values
  const { unit, currency, series } = chart;
  const [main] = series;
  const room = series.find(({ key }) => key === ROOM);
  if (!main || main.points.length < FEWEST_BARS) return null;

  const formatValue = (value: number | null) =>
    getCellText(unit, unit === "money" && currency ? { amount: String(value ?? 0), currency } : value);
  // The only bars without a name are hours that aren't on a work item
  const rows = main.points.map(({ key, name, value }) => ({
    key,
    name: name || t("time_weeks.work.no_item"),
    value: Number(value),
  }));
  const getBefore = (row: TReportBar) => room?.points.find(({ key }) => key === row.key)?.value;

  return (
    <div className="@container flex flex-col gap-3 rounded-lg border border-subtle p-4">
      <BarsChart
        data={{ total: null, rows }}
        maxBars={MOST_BARS}
        isShare={unit === "percent"}
        formatValue={formatValue}
        formatShortValue={formatValue}
        getLabel={({ name }) => name ?? ""}
        getBefore={room && getBefore}
        onPick={onPick && (({ key, name }) => onPick(String(key), name ?? ""))}
      />
      <OtherCurrencies others={chart.others} />
      {room && <p className="text-body-xs-regular text-tertiary">{t("answers.room_line")}</p>}
    </div>
  );
}
