/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

// plane imports
import { useTranslation } from "@plane/i18n";
import type { TDashboardChartData, TDashboardChart } from "@plane/types";
import { cn } from "@plane/utils";
// components
import { useAmounts } from "@/components/time-tracking/helper";
// local imports
import { useChartValue, useRowLabel, useShortChartValue } from "./helper";

type TPart = { key: string; label: string; value: number; color: string };

const MAX_BARS = 8;
// More slices are hard to tell apart
const MAX_SLICES = 5;

// These stay apart for colorblind readers too, in this order
const SLICE_COLORS = [
  "text-[#257de0] dark:text-[#338ced]",
  "text-[#f47230] dark:text-[#e76624]",
  "text-[#00b894] dark:text-[#00a888]",
  "text-[#f2a600] dark:text-[#d28e05]",
];
const REST_COLOR = "text-placeholder";

// The same as the progress bar on a project's overview
const STATUS_COLORS: Record<string, string> = {
  todo: "text-placeholder",
  started: "text-[color:var(--background-color-info-primary)]",
  waiting: "text-[color:var(--background-color-warning-primary)]",
};

/** The rows with their labels and colors. The smallest ones become one row when there are too many. */
const useParts = (chart: TDashboardChart, data: TDashboardChartData, max: number): TPart[] => {
  const { t } = useTranslation();
  const getLabel = useRowLabel(chart.split);
  const isFolded = data.rows.length > max;
  const shown = isFolded ? data.rows.slice(0, max - 1) : data.rows;
  const rest = data.rows.slice(shown.length);
  return [
    ...shown.map((row, index) => ({
      key: row.key ?? "none",
      label: getLabel(row),
      value: row.value,
      color:
        chart.split === "status" ? (STATUS_COLORS[row.key ?? ""] ?? REST_COLOR) : (SLICE_COLORS[index] ?? REST_COLOR),
    })),
    ...(isFolded
      ? [
          {
            key: "rest",
            label: t("dashboards.others", { count: rest.length }),
            value: rest.reduce((sum, row) => sum + row.value, 0),
            color: REST_COLOR,
          },
        ]
      : []),
  ];
};

type Props = { chart: TDashboardChart; data: TDashboardChartData };

/** What clients pay in other currencies. It's never added to the total, so it has its own line. */
export function OtherCurrencies(props: { data: TDashboardChartData }) {
  const formatAmounts = useAmounts();
  const others = formatAmounts(props.data.others ?? []);
  return others ? <p className="text-body-xs-regular text-tertiary tabular-nums">+ {others}</p> : null;
}

export function NumberChart(props: Props) {
  const { chart, data } = props;
  const formatValue = useChartValue(chart.measure);
  return (
    <div className="flex flex-col gap-0.5">
      <p className="text-h2-semibold break-words text-primary tabular-nums">{formatValue(data.total)}</p>
      <OtherCurrencies data={data} />
    </div>
  );
}

export function BarsChart(props: Props) {
  const { chart, data } = props;
  const formatValue = useChartValue(chart.measure);
  const parts = useParts(chart, data, MAX_BARS);
  const highest = Math.max(...parts.map(({ value }) => value), 1);

  return (
    <ul className="grid grid-cols-[minmax(0,auto)_minmax(3rem,1fr)_auto] gap-x-3 gap-y-2 text-body-xs-regular">
      {parts.map(({ key, label, value }) => (
        <li key={key} className="col-span-full grid grid-cols-subgrid items-center">
          <span className="max-w-32 truncate text-secondary" title={label}>
            {label}
          </span>
          <span aria-hidden className="flex h-4.5">
            <span
              className="rounded-r-sm bg-accent-primary transition-[width] duration-300 motion-reduce:transition-none"
              style={{ width: `${(value / highest) * 100}%` }}
            />
          </span>
          <span className="text-body-xs-medium text-primary tabular-nums">{formatValue(value)}</span>
        </li>
      ))}
    </ul>
  );
}

const RADIUS = 40;
const LENGTH = 2 * Math.PI * RADIUS;
const GAP = 2;

export function DonutChart(props: Props) {
  const { chart, data } = props;
  const formatValue = useChartValue(chart.measure);
  const formatShortValue = useShortChartValue(chart.measure);
  const parts = useParts(chart, data, MAX_SLICES);
  const sum = parts.reduce((total, { value }) => total + value, 0);
  const slices = parts.filter(({ value }) => value > 0);
  // One slice is a full ring, without a gap
  const gap = slices.length > 1 ? GAP : 0;
  let start = 0;

  return (
    <div className="flex flex-col items-center gap-x-8 gap-y-4 @xs:flex-row">
      <div className="relative size-32 shrink-0">
        {/* The list next to it says the same in words */}
        <svg aria-hidden viewBox="0 0 100 100" className="size-full -rotate-90 fill-none">
          {slices.map(({ key, value, color }) => {
            const length = (value / sum) * LENGTH;
            const offset = start;
            start += length;
            return (
              <circle
                key={key}
                cx="50"
                cy="50"
                r={RADIUS}
                strokeWidth="14"
                strokeDasharray={`${Math.max(length - gap, 1)} ${LENGTH}`}
                strokeDashoffset={-offset}
                className={cn("stroke-current", color)}
              />
            );
          })}
        </svg>
        <span className="absolute inset-0 grid place-items-center text-body-md-semibold text-primary tabular-nums">
          {formatShortValue(data.total)}
        </span>
      </div>
      <ul className="flex w-full min-w-0 flex-1 flex-col gap-2 text-body-xs-regular">
        {parts.map(({ key, label, value, color }) => (
          <li key={key} className="flex items-center gap-2">
            <span aria-hidden className={cn("size-2.5 shrink-0 rounded-xs bg-current", color)} />
            <span className="min-w-0 flex-1 truncate text-secondary" title={label}>
              {label}
            </span>
            <span className="text-body-xs-medium text-primary tabular-nums">{formatValue(value)}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

export function LineChart(props: Props) {
  const { chart, data } = props;
  const formatValue = useChartValue(chart.measure);
  const formatShortValue = useShortChartValue(chart.measure);
  const getLabel = useRowLabel(chart.split);
  const highest = Math.max(...data.rows.map(({ value }) => value), 1);
  const points = data.rows.map((row, index) => ({
    row,
    x: ((index + 0.5) / data.rows.length) * 100,
    y: (row.value / highest) * 100,
  }));

  return (
    <div className="relative pt-7">
      <svg
        aria-hidden
        viewBox="0 0 100 100"
        preserveAspectRatio="none"
        className="absolute inset-x-0 top-7 h-28 w-full overflow-visible fill-none stroke-current text-accent-primary"
      >
        <polyline
          points={points.map(({ x, y }) => `${x},${100 - y}`).join(" ")}
          strokeWidth="2"
          strokeLinejoin="round"
          vectorEffect="non-scaling-stroke"
        />
      </svg>
      <ol className="flex">
        {points.map((point, index) => (
          <li key={point.row.key} className="flex min-w-0 flex-1 flex-col-reverse items-center gap-2">
            <span
              className={cn("text-caption-sm-regular whitespace-nowrap text-tertiary", {
                // Every other date is enough in a narrow card
                "@max-[17rem]:invisible": index % 2 === 1,
              })}
            >
              {getLabel(point.row)}
            </span>
            <span className="relative h-28 w-full border-b border-subtle">
              <span
                className="absolute left-1/2 size-2.5 -translate-x-1/2 translate-y-1/2 rounded-full border-2 border-[color:var(--background-color-surface-1)] bg-accent-primary"
                style={{ bottom: `${point.y}%` }}
              />
              <span
                className="absolute inset-x-0 pb-2 text-center text-caption-md-medium whitespace-nowrap text-primary tabular-nums"
                title={formatValue(point.row.value)}
                style={{ bottom: `${point.y}%` }}
              >
                <span className="rounded-xs bg-surface-1/80 px-0.5">{formatShortValue(point.row.value)}</span>
              </span>
            </span>
          </li>
        ))}
      </ol>
    </div>
  );
}
