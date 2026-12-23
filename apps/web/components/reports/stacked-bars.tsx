/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { sortBy } from "lodash-es";
// plane imports
import { useTranslation } from "@plane/i18n";
import type { TReportBar } from "@plane/types";
import { cn } from "@plane/utils";
// components
import { REST_COLOR, SLICE_COLORS } from "@/components/dashboards/charts";

type TProps = {
  rows: TReportBar[];
  formatValue: (value: number | null) => string;
  getLabel: (row: TReportBar, isShort?: boolean) => string;
  getPartLabel: (part: TReportBar) => string;
  /** Look behind a bar, or behind one part of it */
  onPick?: (row: TReportBar, part?: TReportBar) => void;
};

type TSeries = { key: string; label: string; color: string; total: number };

const MAX_ROWS = 24;
const REST = "rest";

const keyOf = (part: Pick<TReportBar, "key">) => String(part.key ?? "none");

/** The parts with the most in them get a color of their own. The others share one. */
const useSeries = ({ rows, getPartLabel }: Pick<TProps, "rows" | "getPartLabel">): TSeries[] => {
  const { t } = useTranslation();
  const found = new Map<string, Omit<TSeries, "color">>();
  rows.forEach(({ parts }) =>
    parts?.forEach((part) => {
      const key = keyOf(part);
      const total = (found.get(key)?.total ?? 0) + (part.value ?? 0);
      found.set(key, { key, label: found.get(key)?.label ?? getPartLabel(part), total });
    })
  );
  const all = sortBy(
    [...found.values()].filter(({ total }) => total > 0),
    ({ total }) => -total
  );
  const named = all.length > SLICE_COLORS.length ? all.slice(0, SLICE_COLORS.length) : all;
  const rest = all.slice(named.length);
  return [
    ...named.map(({ key, label, total }, index) => ({ key, label, total, color: SLICE_COLORS[index] })),
    ...(rest.length > 0
      ? [
          {
            key: REST,
            label: t("reports.chart.others", { count: rest.length }),
            color: REST_COLOR,
            total: rest.reduce((sum, { total }) => sum + total, 0),
          },
        ]
      : []),
  ];
};

const getSeriesValue = (row: TReportBar, series: TSeries, all: TSeries[]) => {
  const named = new Set(all.map(({ key }) => key));
  const parts = row.parts ?? [];
  if (series.key !== REST) return parts.find((part) => keyOf(part) === series.key)?.value ?? 0;
  return parts.reduce((sum, part) => sum + (named.has(keyOf(part)) ? 0 : (part.value ?? 0)), 0);
};

function Legend(props: { series: TSeries[] }) {
  return (
    <ul className="flex flex-wrap gap-x-4 gap-y-1.5 text-body-xs-regular text-secondary">
      {props.series.map(({ key, label, color }) => (
        <li key={key} className="flex min-w-0 items-center gap-1.5">
          <span aria-hidden className={cn("size-2.5 shrink-0 rounded-xs bg-current", color)} />
          <span className="max-w-48 truncate" title={label}>
            {label}
          </span>
        </li>
      ))}
    </ul>
  );
}

/** The parts of a row in words, because colors alone don't tell. */
const describe = (row: TReportBar, series: TSeries[], formatValue: TProps["formatValue"]) =>
  series
    .map((item) => ({ item, value: getSeriesValue(row, item, series) }))
    .filter(({ value }) => value > 0)
    .map(({ item, value }) => `${item.label} ${formatValue(value)}`)
    .join(", ");

/** One bar for each row, split into its parts. */
export function StackedBarsChart(props: TProps) {
  const { rows, formatValue, getLabel, onPick } = props;
  // hooks
  const { t } = useTranslation();
  const series = useSeries(props);
  // derived values
  const shown = rows.slice(0, MAX_ROWS);
  const highest = Math.max(...shown.map(({ value }) => value ?? 0)) || 1;

  return (
    <div className="flex flex-col gap-4">
      <Legend series={series} />
      <ul className="grid grid-cols-[minmax(0,auto)_minmax(3rem,1fr)_auto] gap-x-3 gap-y-2 text-body-xs-regular">
        {shown.map((row) => {
          const label = getLabel(row);
          const description = describe(row, series, formatValue);
          return (
            <li key={keyOf(row)} className="relative col-span-full grid grid-cols-subgrid items-center">
              <button
                type="button"
                title={label}
                disabled={!onPick}
                aria-label={t("dashboards.behind", {
                  name: label,
                  value: [formatValue(row.value), description].filter(Boolean).join(". "),
                })}
                onClick={() => onPick?.(row)}
                className="max-w-32 truncate text-start text-secondary outline-none after:absolute after:inset-0 after:rounded-sm hover:after:bg-layer-transparent-hover focus-visible:after:ring-2 focus-visible:after:ring-accent-strong @xl:max-w-56"
              >
                {label}
              </button>
              <span aria-hidden className="flex h-4.5 gap-0.5">
                {series.map((item) => {
                  const value = getSeriesValue(row, item, series);
                  const part = row.parts?.find((candidate) => keyOf(candidate) === item.key);
                  if (value <= 0) return null;
                  return (
                    // For the mouse only: the button beside it opens the whole bar, and the table has every part
                    <button
                      type="button"
                      tabIndex={-1}
                      disabled={!onPick || !part}
                      key={item.key}
                      title={`${item.label}: ${formatValue(value)}`}
                      onClick={() => part && onPick?.(row, part)}
                      className={cn(
                        "relative z-1 min-w-px bg-current first:rounded-l-xs last:rounded-r-sm",
                        item.color,
                        onPick && part && "cursor-pointer"
                      )}
                      style={{ width: `${(value / highest) * 100}%` }}
                    />
                  );
                })}
              </span>
              <span className="text-body-xs-medium text-primary tabular-nums">{formatValue(row.value)}</span>
            </li>
          );
        })}
      </ul>
      {rows.length > shown.length && (
        <p className="text-body-xs-regular text-tertiary">
          {t("reports.chart.more_in_table", { count: rows.length - shown.length })}
        </p>
      )}
    </div>
  );
}

// More dates than this don't fit next to each other
const MAX_DATES = 12;

/** One line for each part, over time. */
export function ManyLinesChart(props: TProps) {
  const { rows, formatValue, getLabel, onPick } = props;
  // hooks
  const { t } = useTranslation();
  const series = useSeries(props);
  // derived values
  const values = series.map((item) => rows.map((row) => getSeriesValue(row, item, series)));
  const highest = Math.max(...values.flat()) || 1;
  const step = Math.ceil(rows.length / MAX_DATES);
  const getX = (index: number) => ((index + 0.5) / rows.length) * 100;

  return (
    <div className="flex flex-col gap-4">
      <Legend series={series} />
      <div className="relative pt-5">
        <span aria-hidden className="absolute start-0 top-0 text-caption-sm-regular text-tertiary tabular-nums">
          {formatValue(highest)}
        </span>
        <svg
          aria-hidden
          viewBox="0 0 100 100"
          preserveAspectRatio="none"
          className="pointer-events-none absolute inset-x-0 top-5 h-40 w-full overflow-visible fill-none"
        >
          <line x1="0" x2="100" y1="0" y2="0" vectorEffect="non-scaling-stroke" className="stroke-subtle" />
          {series.map((item, place) => (
            <polyline
              key={item.key}
              points={values[place].map((value, index) => `${getX(index)},${100 - (value / highest) * 100}`).join(" ")}
              strokeWidth="2"
              strokeLinejoin="round"
              vectorEffect="non-scaling-stroke"
              className={cn("stroke-current", item.color)}
            />
          ))}
        </svg>
        <ol className="flex">
          {rows.map((row, index) => {
            const place = Math.floor(index / step);
            return (
              <li key={keyOf(row)} className="relative flex min-w-0 flex-1 flex-col-reverse items-center gap-2">
                <span
                  className={cn("text-caption-sm-regular whitespace-nowrap text-tertiary", {
                    invisible: index % step !== 0,
                    "@max-xl:invisible": place % 2 === 1,
                    "@max-sm:invisible": place % 4 !== 0,
                  })}
                >
                  {getLabel(row, true)}
                </span>
                <span className="h-40 w-full border-b border-subtle" />
                <button
                  type="button"
                  disabled={!onPick}
                  title={`${getLabel(row)}: ${describe(row, series, formatValue) || formatValue(row.value)}`}
                  aria-label={t("dashboards.behind", {
                    name: getLabel(row),
                    value: [formatValue(row.value), describe(row, series, formatValue)].filter(Boolean).join(". "),
                  })}
                  onClick={() => onPick?.(row)}
                  className="absolute inset-0 rounded-sm outline-none hover:bg-layer-transparent-hover focus-visible:ring-2 focus-visible:ring-accent-strong"
                />
              </li>
            );
          })}
        </ol>
      </div>
    </div>
  );
}
