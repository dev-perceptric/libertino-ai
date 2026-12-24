/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

/* oxlint-disable react/no-array-index-key -- a document is drawn once, nothing moves */
import { Line, Path, Polyline, Rect, StyleSheet, Svg, Text, View } from "@react-pdf/renderer";
import { z } from "zod";
import type { TDocumentLanguage } from "./format";
import { formatFor } from "./format";
import { amountSchema, formatNumber, formatTime, TIME_UNITS } from "./report-format";
import type { TReportTexts } from "./texts/report";
import { currencySchema } from "./types";

const partSchema = z.strictObject({ label: z.string(), value: z.number().nullable() });

export const chartSchema = z.strictObject({
  kind: z.enum(["number", "bars", "line", "stacked", "donut"]),
  label: z.string(),
  unit: z.enum(["minutes", "number", "share", "money"]),
  currency: currencySchema.optional(),
  /** Amounts in other currencies, which the drawing leaves out */
  others: z.array(amountSchema).optional(),
  /** Set when the bars are days, weeks or months, and their labels the first day of each */
  time: z.enum(TIME_UNITS).optional(),
  total: z.number().nullable(),
  bars: z.array(z.strictObject({ ...partSchema.shape, parts: z.array(partSchema) })),
  /** What isn't drawn */
  rest: z.strictObject({ count: z.number().int(), value: z.number().nullable() }).optional(),
});

type TChart = z.infer<typeof chartSchema>;
type TPart = z.infer<typeof partSchema>;
type TChartProps = { chart: TChart; width: number; accent: string; language: TDocumentLanguage; text: TReportTexts };

// The colors of the charts in the app. These stay apart for colorblind readers too, in this order
const COLORS = ["#257de0", "#f47230", "#00b894", "#f2a600"];
const REST_COLOR = "#a1a1aa";
const TRACK = "#f4f4f5";
const AXIS = "#d4d4d8";

const MOST_BARS = 12;
const MOST_SLICES = 5;
const HEIGHT = 130;
const BAR_HEIGHT = 9;
const MOST_LABELS = 6;
const DONUT = 120;
const DONUT_HOLE = 34;

const styles = StyleSheet.create({
  chart: { marginBottom: 14 },
  label: { fontWeight: 700, marginBottom: 6 },
  number: { fontSize: 30, lineHeight: 1.2, fontWeight: 700 },
  bar: { flexDirection: "row", alignItems: "center", marginBottom: 4 },
  barLabel: { width: "30%", paddingRight: 10 },
  barValue: { width: "20%", textAlign: "right" },
  track: { flex: 1, height: BAR_HEIGHT },
  muted: { color: "#52525b" },
  axis: { flexDirection: "row", justifyContent: "space-between", marginTop: 3, fontSize: 8, color: "#52525b" },
  legend: { flexDirection: "row", flexWrap: "wrap", marginTop: 6 },
  legendItem: { flexDirection: "row", alignItems: "center", marginRight: 14, marginBottom: 3 },
  dot: { width: 8, height: 8, marginRight: 5 },
  donut: { flexDirection: "row", alignItems: "center" },
  slices: { marginLeft: 24, flex: 1 },
});

const sum = (parts: { value: number | null }[]): number => parts.reduce((all, { value }) => all + (value ?? 0), 0);

const barLabel = (label: string, { chart, language }: Pick<TChartProps, "chart" | "language">): string =>
  chart.time ? formatTime(label, chart.time, language) : label;

/** The first ones, with the others as one at the end. Null when they can't be added up. */
const fold = (
  parts: TPart[],
  most: number,
  rest: TChart["rest"],
  text: TReportTexts
): (TPart & { isRest?: true })[] => {
  const left = parts.slice(most);
  const count = left.length + (rest?.count ?? 0);
  if (!count) return parts;
  const value = rest?.value === null ? null : sum(left) + (rest?.value ?? 0);
  return [...parts.slice(0, most), { label: text.more.replace("{count}", String(count)), value, isRest: true }];
};

const Bars = ({ chart, accent, language, text }: TChartProps) => {
  const bars = fold(chart.bars, MOST_BARS, chart.rest, text);
  // The rest can be longer than any of them, and it's no bar of its own
  const most = Math.max(...bars.map(({ value, isRest }) => (isRest ? 0 : (value ?? 0))), 0);
  return (
    <View>
      {bars.map(({ label, value, isRest }, index) => (
        <View key={index} style={styles.bar} wrap={false}>
          <Text style={isRest ? [styles.barLabel, styles.muted] : styles.barLabel}>
            {isRest ? label : barLabel(label, { chart, language })}
          </Text>
          <View style={isRest ? styles.track : [styles.track, { backgroundColor: TRACK }]}>
            {!isRest && most > 0 && (value ?? 0) > 0 ? (
              <View style={{ width: `${((value ?? 0) / most) * 100}%`, height: BAR_HEIGHT, backgroundColor: accent }} />
            ) : null}
          </View>
          <Text style={styles.barValue}>
            {formatNumber(value, chart.unit, language, chart.currency) || (isRest ? "" : "–")}
          </Text>
        </View>
      ))}
    </View>
  );
};

/** The names of the parts, the biggest first. The ones after them share one color. */
const seriesOf = ({ bars }: TChart): string[] => {
  const totals = new Map<string, number>();
  for (const { label, value } of bars.flatMap(({ parts }) => parts)) {
    totals.set(label, (totals.get(label) ?? 0) + (value ?? 0));
  }
  return [...totals].toSorted((a, b) => b[1] - a[1]).map(([label]) => label);
};

const colorOf = (index: number): string => COLORS[index] ?? REST_COLOR;

const Legend = ({ labels, text }: { labels: string[]; text: TReportTexts }) => {
  const left = labels.length - COLORS.length;
  const shown = labels.slice(0, COLORS.length);
  return (
    <View style={styles.legend}>
      {[...shown, ...(left > 0 ? [text.more.replace("{count}", String(left))] : [])].map((label, index) => (
        <View key={index} style={styles.legendItem}>
          <View style={[styles.dot, { backgroundColor: colorOf(index) }]} />
          <Text>{label}</Text>
        </View>
      ))}
    </View>
  );
};

/** A few labels under a chart that runs from old to new. */
const Axis = (props: TChartProps) => {
  const { bars } = props.chart;
  const step = Math.max(1, Math.ceil(bars.length / MOST_LABELS));
  return (
    <View style={styles.axis}>
      {bars
        .filter((_, index) => index % step === 0)
        .map(({ label }, index) => (
          <Text key={index}>{barLabel(label, props)}</Text>
        ))}
    </View>
  );
};

const Stacked = (props: TChartProps) => {
  const { chart, language, text } = props;
  const series = seriesOf(chart);
  const bars = chart.time ? chart.bars : chart.bars.slice(0, MOST_BARS);
  const most = Math.max(...bars.map(({ value }) => value ?? 0), 0);
  const inOrder = (parts: TPart[]) =>
    parts
      .map(({ label, value }) => ({
        color: colorOf(series.indexOf(label)),
        at: series.indexOf(label),
        value: value ?? 0,
      }))
      .filter(({ value }) => value > 0)
      .toSorted((a, b) => a.at - b.at);
  if (chart.time) return <Columns {...props} series={series} most={most} inOrder={inOrder} />;
  return (
    <View>
      {bars.map(({ label, value, parts }, index) => (
        <View key={index} style={styles.bar} wrap={false}>
          <Text style={styles.barLabel}>{label}</Text>
          <View style={[styles.track, { backgroundColor: TRACK, flexDirection: "row" }]}>
            {inOrder(parts).map((part, at) => (
              <View
                key={at}
                style={{ width: `${(part.value / most) * 100}%`, height: BAR_HEIGHT, backgroundColor: part.color }}
              />
            ))}
          </View>
          <Text style={styles.barValue}>{formatNumber(value, chart.unit, language, chart.currency)}</Text>
        </View>
      ))}
      {chart.bars.length > bars.length || chart.rest ? (
        <Text style={styles.muted}>
          {text.more.replace("{count}", String(chart.bars.length - bars.length + (chart.rest?.count ?? 0)))}
        </Text>
      ) : null}
      <Legend labels={series} text={text} />
    </View>
  );
};

type TColumnsProps = TChartProps & {
  series?: string[];
  most: number;
  inOrder: (parts: TPart[], value: number | null) => { color: string; value: number }[];
};

/** Where the axis is and how high a value goes, with room below it for a loss. */
const scaleOf = (most: number, least: number, height: number) => {
  const range = most - Math.min(least, 0) || 1;
  return { axis: (most / range) * height, heightOf: (value: number) => (value / range) * height };
};

const leastOf = (chart: TChart): number => Math.min(...chart.bars.map(({ value }) => value ?? 0), 0);

/** Standing bars, one for each day, week or month. */
const Columns = ({ series, most, inOrder, ...props }: TColumnsProps) => {
  const { chart, width, language, text } = props;
  const room = width / Math.max(chart.bars.length, 1);
  const gap = Math.min(room * 0.25, 8);
  // Only what isn't split into parts can be below zero
  const { axis, heightOf } = scaleOf(most, series ? 0 : leastOf(chart), HEIGHT);
  return (
    <View wrap={false}>
      <Text style={[styles.muted, { fontSize: 8 }]}>{formatNumber(most, chart.unit, language, chart.currency)}</Text>
      <Svg width={width} height={HEIGHT} viewBox={`0 0 ${width} ${HEIGHT}`}>
        {chart.bars.flatMap(({ parts, value }, index) => {
          let top = axis;
          return inOrder(parts, value).map((part, at) => {
            const height = Math.abs(heightOf(part.value));
            if (part.value > 0) top -= height;
            return (
              <Rect
                key={`${index}-${at}`}
                x={index * room + gap / 2}
                y={top}
                width={room - gap}
                height={height}
                fill={part.color}
              />
            );
          });
        })}
        <Line x1={0} y1={axis} x2={width} y2={axis} stroke={AXIS} strokeWidth={1} />
      </Svg>
      <Axis {...props} />
      {series?.length ? <Legend labels={series} text={text} /> : null}
    </View>
  );
};

const Lines = (props: TChartProps) => {
  const { chart, width, accent, language, text } = props;
  const series = seriesOf(chart).slice(0, COLORS.length);
  const lines = series.length
    ? series.map((name, index) => ({
        color: colorOf(index),
        values: chart.bars.map(({ parts }) => parts.find(({ label }) => label === name)?.value ?? 0),
      }))
    : [{ color: accent, values: chart.bars.map(({ value }) => value ?? 0) }];
  const most = Math.max(...lines.flatMap(({ values }) => values), 0);
  const { axis, heightOf } = scaleOf(most, Math.min(...lines.flatMap(({ values }) => values), 0), HEIGHT - 4);
  const step = width / Math.max(chart.bars.length - 1, 1);
  return (
    <View wrap={false}>
      <Text style={[styles.muted, { fontSize: 8 }]}>{formatNumber(most, chart.unit, language, chart.currency)}</Text>
      <Svg width={width} height={HEIGHT} viewBox={`0 0 ${width} ${HEIGHT}`}>
        <Line x1={0} y1={axis + 2} x2={width} y2={axis + 2} stroke={AXIS} strokeWidth={1} />
        {lines.map(({ color, values }, index) => (
          <Polyline
            key={index}
            points={values.map((value, at) => `${at * step},${axis + 2 - heightOf(value)}`).join(" ")}
            stroke={color}
            strokeWidth={1.75}
            fill="none"
          />
        ))}
      </Svg>
      <Axis {...props} />
      {series.length ? <Legend labels={seriesOf(chart)} text={text} /> : null}
    </View>
  );
};

/** A piece of a ring from one share of it to another. */
const slicePath = (from: number, to: number): string => {
  const half = DONUT / 2;
  // A whole ring starts and ends in the same place, and would be nothing
  const end = Math.min(to, from + 0.9999);
  const point = (share: number, radius: number) =>
    [Math.sin(share * 2 * Math.PI), -Math.cos(share * 2 * Math.PI)].map((way) => half + way * radius).join(" ");
  const isLong = end - from > 0.5 ? 1 : 0;
  return [
    `M ${point(from, half)}`,
    `A ${half} ${half} 0 ${isLong} 1 ${point(end, half)}`,
    `L ${point(end, DONUT_HOLE)}`,
    `A ${DONUT_HOLE} ${DONUT_HOLE} 0 ${isLong} 0 ${point(from, DONUT_HOLE)}`,
    "Z",
  ].join(" ");
};

const Donut = ({ chart, language, text }: TChartProps) => {
  const most = chart.bars.length > MOST_SLICES || chart.rest ? COLORS.length : MOST_SLICES;
  const slices = fold(chart.bars, most, chart.rest, text);
  const all = sum(slices);
  let from = 0;
  const drawn = slices.map(({ label, value }, index) => {
    const start = from;
    from += all > 0 ? (value ?? 0) / all : 0;
    return { label, value, start, end: from, color: colorOf(index) };
  });
  return (
    <View style={styles.donut} wrap={false}>
      <Svg width={DONUT} height={DONUT} viewBox={`0 0 ${DONUT} ${DONUT}`}>
        {drawn
          .filter(({ start, end }) => end > start)
          .map(({ start, end, color }, index) => (
            <Path key={index} d={slicePath(start, end)} fill={color} stroke="#ffffff" strokeWidth={1} />
          ))}
      </Svg>
      <View style={styles.slices}>
        {drawn.map(({ label, value, color }, index) => (
          <View key={index} style={styles.bar}>
            <View style={[styles.dot, { backgroundColor: color }]} />
            <Text style={{ flex: 1 }}>{label}</Text>
            <Text>{formatNumber(value, chart.unit, language, chart.currency)}</Text>
          </View>
        ))}
      </View>
    </View>
  );
};

const Drawing = (props: TChartProps) => {
  const { chart, accent, language } = props;
  switch (chart.kind) {
    case "number":
      return <Text style={styles.number}>{formatNumber(chart.total, chart.unit, language, chart.currency)}</Text>;
    case "donut":
      return <Donut {...props} />;
    case "line":
      return <Lines {...props} />;
    case "stacked":
      return <Stacked {...props} />;
    case "bars": {
      if (!chart.time) return <Bars {...props} />;
      const most = Math.max(...chart.bars.map(({ value }) => value ?? 0), 0);
      return <Columns {...props} most={most} inOrder={(_, value) => [{ color: accent, value: value ?? 0 }]} />;
    }
  }
};

export const ReportChart = (props: TChartProps) =>
  props.chart.kind !== "number" && !props.chart.bars.length ? null : (
    <View style={styles.chart}>
      <Text style={styles.label}>{props.chart.label}</Text>
      <Drawing {...props} />
      {props.chart.others?.map(({ amount, currency }) => (
        <Text key={currency} style={styles.muted}>
          + {formatFor(props.language).money(amount, currency)}
        </Text>
      ))}
    </View>
  );
