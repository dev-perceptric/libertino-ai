/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

// plane imports
import { useTranslation } from "@plane/i18n";
import type { TReportBar, TReportRest } from "@plane/types";
import { cn } from "@plane/utils";

/** What a chart draws, and the words around it. Dashboards and reports both use these charts. */
export type TChartProps = {
  data: { total: number | null; rows: TReportBar[]; rest?: TReportRest | null };
  formatValue: (value: number | null) => string;
  /** The same for tight spots */
  formatShortValue: (value: number | null) => string;
  getLabel: (row: TReportBar) => string;
  getShortLabel?: (row: TReportBar) => string;
  /** When a color means something. Otherwise they go by place. */
  getColor?: (row: TReportBar) => string;
  /** The most bars to show. A line below says what's left out. */
  maxBars?: number;
  /** The rows are dates, from old to new */
  isOverTime?: boolean;
  /** Shares can't be added up */
  isShare?: boolean;
  /** The same row in the period it's compared with */
  getBefore?: (row: TReportBar, index: number) => number | null | undefined;
  /** Look behind a row. Its label becomes the button. */
  onPick?: (row: TReportBar) => void;
  /** Look behind the number that has no rows, and what that number is called */
  total?: { label: string; onPick: () => void };
};

type TPart = { key: string; label: string; value: number | null; color: string; row?: TReportBar };

const MAX_BARS = 8;
// More slices are hard to tell apart
const MAX_SLICES = 5;

// These stay apart for colorblind readers too, in this order
export const SLICE_COLORS = [
  "text-[#257de0] dark:text-[#338ced]",
  "text-[#f47230] dark:text-[#e76624]",
  "text-[#00b894] dark:text-[#00a888]",
  "text-[#f2a600] dark:text-[#d28e05]",
];
export const REST_COLOR = "text-placeholder";

const addUp = (rows: TReportBar[]) => rows.reduce((sum, row) => sum + (row.value ?? 0), 0);

/** The slices with their labels and colors. The smallest ones become one when there are too many. */
const useSlices = ({ data, getLabel, getColor }: TChartProps, max: number): TPart[] => {
  const { t } = useTranslation();
  const isFolded = data.rows.length > max || Boolean(data.rest);
  const shown = isFolded ? data.rows.slice(0, max - 1) : data.rows;
  const rest = data.rows.slice(shown.length);
  return [
    ...shown.map((row, index) => ({
      key: String(row.key ?? "none"),
      label: getLabel(row),
      value: row.value,
      color: getColor ? getColor(row) : (SLICE_COLORS[index] ?? REST_COLOR),
      row,
    })),
    ...(isFolded
      ? [
          {
            key: "rest",
            label: t("dashboards.others", { count: rest.length + (data.rest?.count ?? 0) }),
            value: addUp(rest) + (data.rest?.value ?? 0),
            color: REST_COLOR,
          },
        ]
      : []),
  ];
};

/** A label, which is also the button for its whole row when there's something behind it. */
function RowLabel(props: { label: string; value: string; className?: string; onPick?: () => void }) {
  const { label, value, className, onPick } = props;
  const { t } = useTranslation();
  if (!onPick)
    return (
      <span className={cn("truncate text-secondary", className)} title={label}>
        {label}
      </span>
    );
  return (
    <button
      type="button"
      title={label}
      aria-label={t("dashboards.behind", { name: label, value })}
      onClick={onPick}
      className={cn(
        "truncate text-start text-secondary outline-none after:absolute after:inset-0 after:rounded-sm hover:after:bg-layer-transparent-hover focus-visible:after:ring-2 focus-visible:after:ring-accent-strong",
        className
      )}
    >
      {label}
    </button>
  );
}

/** Where zero is, and how much there is from the lowest to the highest value. Without anything below zero, that's 0. */
export const getScale = (values: number[]) => {
  const lowest = Math.min(0, ...values);
  const range = Math.max(0, ...values) - lowest || 1;
  return { zero: (-lowest / range) * 100, getPlace: (value: number) => ((value - lowest) / range) * 100 };
};

const NOTE = "text-body-xs-regular text-tertiary";

/** What a chart left out. As a bar of its own it would be the longest one, and make the rest hard to tell apart. */
export function MoreNote(props: { count: number; value: number | null; formatValue: TChartProps["formatValue"] }) {
  const { count, value, formatValue } = props;
  const { t } = useTranslation();
  if (count === 0) return null;
  return (
    <p className={NOTE}>
      {value === null
        ? t("dashboards.more", { count })
        : t("dashboards.more_with", { count, value: formatValue(value) })}
    </p>
  );
}

/** A chart over time leaves out the oldest dates, and never the newest. */
export function EarlierNote({ count }: { count: number }) {
  const { t } = useTranslation();
  return count > 0 && <p className={NOTE}>{t("dashboards.earlier", { count })}</p>;
}

export function NumberChart(props: TChartProps) {
  const { data, formatValue, total } = props;
  const { t } = useTranslation();
  const text = formatValue(data.total);
  const className = cn(
    "text-h2-semibold break-words tabular-nums",
    Number(data.total) < 0 ? "text-danger-primary" : "text-primary"
  );
  if (!total || !data.total) return <p className={className}>{text}</p>;
  return (
    <button
      type="button"
      aria-label={t("dashboards.behind", { name: total.label, value: text })}
      onClick={total.onPick}
      className={cn(
        className,
        "max-w-full self-start rounded-xs text-start outline-none hover:underline focus-visible:ring-2 focus-visible:ring-accent-strong"
      )}
    >
      {text}
    </button>
  );
}

export function BarsChart(props: TChartProps) {
  const { data, formatValue, getLabel, getBefore, maxBars = MAX_BARS, isOverTime, isShare, onPick } = props;
  const { rows, rest } = data;
  const first = isOverTime ? Math.max(rows.length - maxBars, 0) : 0;
  const bars = rows.slice(first, first + maxBars).map((row, place) => ({
    row,
    value: row.value ?? 0,
    // It's found by its place in the whole list
    old: getBefore?.(row, first + place) ?? 0,
  }));
  const left = isOverTime ? [] : rows.slice(maxBars);
  // A share is less than one, so the longest bar decides
  const { zero, getPlace } = getScale(bars.flatMap(({ value, old }) => [value, old]));
  // What's below zero goes the other way
  const getBar = (value: number) => ({
    marginInlineStart: `${Math.min(getPlace(value), zero)}%`,
    width: `${Math.abs(getPlace(value) - zero)}%`,
  });

  return (
    <div className="flex flex-col gap-3">
      <EarlierNote count={first} />
      <ul className="grid grid-cols-[minmax(0,auto)_minmax(3rem,1fr)_auto] gap-x-3 gap-y-2 text-body-xs-regular">
        {bars.map(({ row, value, old }) => (
          <li key={String(row.key ?? "none")} className="relative col-span-full grid grid-cols-subgrid items-center">
            <RowLabel
              label={getLabel(row)}
              value={formatValue(row.value)}
              className={maxBars > MAX_BARS ? "max-w-32 @xl:max-w-56" : "max-w-32"}
              onPick={onPick && (() => onPick(row))}
            />
            <span aria-hidden className="flex flex-col">
              <span
                className={cn(
                  "h-4.5 transition-[width] duration-300 motion-reduce:transition-none",
                  value < 0 ? "rounded-l-sm bg-danger-primary" : "rounded-r-sm bg-accent-primary"
                )}
                style={getBar(value)}
              />
              {getBefore && (
                <span
                  className={cn(
                    "h-1",
                    old < 0 ? "rounded-l-sm bg-danger-primary/40" : "rounded-r-sm bg-accent-primary/40"
                  )}
                  style={getBar(old)}
                />
              )}
            </span>
            <span className="text-body-xs-medium text-primary tabular-nums">{formatValue(row.value)}</span>
          </li>
        ))}
      </ul>
      <MoreNote
        count={left.length + (rest?.count ?? 0)}
        value={isShare ? null : addUp(left) + (rest?.value ?? 0)}
        formatValue={formatValue}
      />
    </div>
  );
}

const RADIUS = 40;
const LENGTH = 2 * Math.PI * RADIUS;
const GAP = 2;

export function DonutChart(props: TChartProps) {
  const { data, formatValue, formatShortValue, onPick } = props;
  const parts = useSlices(props, MAX_SLICES);
  const sum = parts.reduce((total, { value }) => total + (value ?? 0), 0);
  const slices = parts.filter(({ value }) => (value ?? 0) > 0);
  // One slice is a full ring, without a gap
  const gap = slices.length > 1 ? GAP : 0;
  let start = 0;

  return (
    <div className="flex flex-col items-center gap-x-8 gap-y-4 @xs:flex-row">
      <div className="relative size-32 shrink-0">
        {/* The list next to it says the same in words */}
        <svg aria-hidden viewBox="0 0 100 100" className="size-full -rotate-90 fill-none">
          {slices.map(({ key, value, color, row }) => {
            const length = ((value ?? 0) / sum) * LENGTH;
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
                className={cn("stroke-current", color, onPick && row && "cursor-pointer")}
                onClick={onPick && row && (() => onPick(row))}
              />
            );
          })}
        </svg>
        <span className="pointer-events-none absolute inset-0 grid place-items-center text-body-md-semibold text-primary tabular-nums">
          {formatShortValue(data.total)}
        </span>
      </div>
      <ul className="flex w-full min-w-0 flex-1 flex-col gap-2 text-body-xs-regular">
        {parts.map(({ key, label, value, color, row }) => (
          <li key={key} className="relative flex items-center gap-2">
            <span aria-hidden className={cn("size-2.5 shrink-0 rounded-xs bg-current", color)} />
            <RowLabel
              label={label}
              value={formatValue(value)}
              className="min-w-0 flex-1"
              onPick={onPick && row && (() => onPick(row))}
            />
            <span className="text-body-xs-medium text-primary tabular-nums">{formatValue(value)}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

// More dates than this don't fit next to each other
const MAX_DATES = 12;
/** The points of a line, in pieces: where a value is missing there's no line, because zero would say something else. */
export const getPieces = (values: (number | null)[], getPlace: (value: number) => number): string[] => {
  const pieces: string[][] = [[]];
  values.forEach((value, index) => {
    if (value === null) pieces.push([]);
    else pieces.at(-1)?.push(`${((index + 0.5) / values.length) * 100},${100 - getPlace(value)}`);
  });
  // One point on its own still makes a dot when the line has round ends
  return pieces.flatMap((points) =>
    points.length === 1 ? [`${points[0]} ${points[0]}`] : points.length ? [points.join(" ")] : []
  );
};

// More dots than this run into each other and hide the line
const MAX_DOTS = 62;
// From here on, a phone has no room for every other date either
const ROOMY_DATES = 8;

export function LineChart(props: TChartProps) {
  const { data, formatValue, formatShortValue, getLabel, getShortLabel = getLabel, getBefore, onPick } = props;
  const { t } = useTranslation();
  const before = getBefore ? data.rows.map((row, index) => getBefore(row, index) ?? null) : [];
  const values = data.rows.map(({ value }) => value);
  // A share is less than one, so the highest point decides
  const { zero, getPlace } = getScale([...values, ...before].map((value) => value ?? 0));
  const step = Math.ceil(data.rows.length / MAX_DATES);

  return (
    <div className="relative pt-7">
      <svg
        aria-hidden
        viewBox="0 0 100 100"
        preserveAspectRatio="none"
        className="absolute inset-x-0 top-7 h-28 w-full overflow-visible fill-none stroke-current text-accent-primary"
      >
        {getPieces(before, getPlace).map((points) => (
          <polyline
            key={points}
            points={points}
            strokeWidth="2"
            strokeLinejoin="round"
            strokeDasharray="4 4"
            vectorEffect="non-scaling-stroke"
            className="opacity-50"
          />
        ))}
        {getPieces(values, getPlace).map((points) => (
          <polyline
            key={points}
            points={points}
            strokeWidth="2"
            strokeLinejoin="round"
            vectorEffect="non-scaling-stroke"
          />
        ))}
      </svg>
      <ol className="flex">
        {data.rows.map((row, index) => {
          const height = `${getPlace(row.value ?? 0)}%`;
          // Every other date is enough in a narrow card, and fewer still when there are many
          const place = Math.floor(index / step);
          const isLeftOut = index % step !== 0;
          const visibility = cn({
            "@max-xl:invisible": data.rows.length > ROOMY_DATES && place % 2 === 1,
            "@max-sm:invisible": data.rows.length > ROOMY_DATES && place % 4 !== 0,
          });
          const label = getShortLabel(row);
          return (
            <li
              key={String(row.key)}
              className="group/point relative flex min-w-0 flex-1 flex-col-reverse items-center gap-2"
            >
              <span
                className={cn("text-caption-sm-regular whitespace-nowrap text-tertiary", visibility, {
                  "@max-[17rem]:invisible": place % 2 === 1,
                  invisible: isLeftOut,
                })}
              >
                {label}
              </span>
              <span className="relative h-28 w-full">
                <span
                  aria-hidden
                  className="absolute inset-x-0 border-b border-subtle"
                  style={{ bottom: `${zero}%` }}
                />
                <span
                  className={cn(
                    "absolute left-1/2 -translate-x-1/2 translate-y-1/2 rounded-full bg-accent-primary",
                    data.rows.length > MAX_DATES
                      ? "size-1.5"
                      : "size-2.5 border-2 border-[color:var(--background-color-surface-1)]",
                    data.rows.length > MAX_DOTS &&
                      "invisible group-focus-within/point:visible group-hover/point:visible",
                    row.value === null && "hidden"
                  )}
                  style={{ bottom: height }}
                />
                <span
                  className={cn(
                    "absolute left-1/2 z-1 -translate-x-1/2 pb-2 text-center text-caption-md-medium whitespace-nowrap text-primary tabular-nums",
                    visibility,
                    isLeftOut && "invisible",
                    "group-focus-within/point:visible group-hover/point:visible"
                  )}
                  title={formatValue(row.value)}
                  style={{ bottom: height }}
                >
                  <span className="rounded-xs bg-surface-1/80 px-0.5">{formatShortValue(row.value)}</span>
                </span>
              </span>
              {onPick && (
                <button
                  type="button"
                  aria-label={t("dashboards.behind", { name: getLabel(row), value: formatValue(row.value) })}
                  title={`${getLabel(row)}: ${formatValue(row.value)}`}
                  onClick={() => onPick(row)}
                  className="absolute inset-0 rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-accent-strong"
                />
              )}
            </li>
          );
        })}
      </ol>
    </div>
  );
}

/** A few columns next to each other for each date, such as what was earned and what it cost. */
export function ColumnsChart(props: {
  rows: TReportBar[];
  /** What the columns are, in the order of the parts, with their totals written out */
  series: { key: string; label: string; total: string; onPick?: () => void }[];
  formatValue: TChartProps["formatValue"];
  formatShortValue: TChartProps["formatShortValue"];
  getLabel: TChartProps["getLabel"];
  onPick?: (row: TReportBar, part: TReportBar) => void;
}) {
  const { rows, series, formatValue, formatShortValue, getLabel, onPick } = props;
  const { t } = useTranslation();
  const { zero, getPlace } = getScale(rows.flatMap(({ parts }) => parts?.map(({ value }) => value ?? 0) ?? []));
  const isNarrow = rows.length > ROOMY_DATES;
  const step = Math.ceil(rows.length / MAX_DATES);

  return (
    <div className="flex flex-col gap-4">
      <ul className="flex flex-wrap gap-x-6 gap-y-2 text-body-xs-regular">
        {series.map(({ key, label, total, onPick: onPickTotal }, place) => (
          <li key={key} className="relative flex min-w-0 items-center gap-2">
            <span aria-hidden className={cn("size-2.5 shrink-0 rounded-xs bg-current", SLICE_COLORS[place])} />
            <RowLabel label={label} value={total} onPick={onPickTotal} />
            <span className="text-body-xs-medium text-primary tabular-nums">{total}</span>
          </li>
        ))}
      </ul>
      <ol className="flex pt-5">
        {rows.map((row, index) => (
          <li key={String(row.key)} className="flex min-w-0 flex-1 flex-col items-center gap-2">
            <span className="relative flex h-32 w-full justify-center gap-0.5 px-0.5">
              <span aria-hidden className="absolute inset-x-0 border-b border-subtle" style={{ bottom: `${zero}%` }} />
              {row.parts?.map((part, place) => {
                const value = part.value ?? 0;
                const name = `${getLabel(row)}, ${series[place]?.label ?? ""}`;
                const className = cn("group/column relative h-full w-full max-w-14", SLICE_COLORS[place]);
                const column = (
                  <>
                    <span
                      aria-hidden
                      className={cn("absolute inset-x-0 bg-current", value < 0 ? "rounded-b-xs" : "rounded-t-xs")}
                      style={{
                        bottom: `${Math.min(getPlace(value), zero)}%`,
                        height: `${Math.abs(getPlace(value) - zero)}%`,
                      }}
                    />
                    <span
                      aria-hidden
                      className={cn(
                        "invisible absolute left-1/2 z-1 -translate-x-1/2 pb-0.5 text-caption-md-medium whitespace-nowrap text-primary tabular-nums group-hover/column:visible group-focus-visible/column:visible",
                        !isNarrow && value && "@2xl:visible"
                      )}
                      style={{ bottom: `${Math.max(getPlace(value), zero)}%` }}
                    >
                      <span className="rounded-xs bg-surface-1/80 px-0.5">{formatShortValue(part.value)}</span>
                    </span>
                  </>
                );
                if (!onPick || !value)
                  return (
                    <span key={String(part.key)} title={`${name}: ${formatValue(part.value)}`} className={className}>
                      <span className="sr-only">{`${name}: ${formatValue(part.value)}`}</span>
                      {column}
                    </span>
                  );
                return (
                  <button
                    key={String(part.key)}
                    type="button"
                    title={`${name}: ${formatValue(part.value)}`}
                    aria-label={t("dashboards.behind", { name, value: formatValue(part.value) })}
                    onClick={() => onPick(row, part)}
                    className={cn(
                      className,
                      "rounded-xs outline-none hover:opacity-80 focus-visible:ring-2 focus-visible:ring-accent-strong"
                    )}
                  >
                    {column}
                  </button>
                );
              })}
            </span>
            <span
              className={cn("text-caption-sm-regular whitespace-nowrap text-tertiary", {
                invisible: index % step !== 0,
                "@max-xl:invisible": isNarrow && Math.floor(index / step) % 2 === 1,
                "@max-[17rem]:invisible": index % 2 === 1,
              })}
            >
              {getLabel(row)}
            </span>
          </li>
        ))}
      </ol>
    </div>
  );
}
