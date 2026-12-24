/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

/* oxlint-disable react/no-array-index-key -- a document is drawn once, nothing moves */
import { StyleSheet, Text, View } from "@react-pdf/renderer";
import { z } from "zod";
import type { TDocumentLanguage } from "./format";
import { cutWords, lineCount } from "./measure";
import { DocumentHeading, DocumentPage, pageRoom, readableOn } from "./parts";
import { chartSchema, ReportChart } from "./report-chart";
import { cellSchema, columnSchema, formatCell, isNumber } from "./report-format";
import type { TCell, TReportColumn } from "./report-format";
import { REPORT_TEXTS } from "./texts/report";
import { daySchema } from "./types";
import type { TBodyProps, TDocumentTemplate } from "./types";

const filterSchema = z.strictObject({
  label: z.string(),
  op: z.enum(["is", "is_not", "contains", "after", "before", "more", "less", "empty", "not_empty"]),
  /** Words that are ready to read, a day, or a number of minutes */
  value: z.union([z.string(), z.number(), z.null()]),
});

const schema = z.strictObject({
  name: z.string(),
  /** The days it's about. Without them it's about the day it was made */
  first: daySchema.nullable(),
  last: daySchema.nullable(),
  today: daySchema,
  filters: z.array(filterSchema),
  chart: chartSchema.nullable(),
  columns: z.array(columnSchema).min(1),
  rows: z.array(z.array(cellSchema)),
  totals: z.array(cellSchema),
  /** Only when some projects are left out */
  scope: z.strictObject({ seen: z.number().int(), all: z.number().int() }).nullable(),
});

type TReport = z.infer<typeof schema>;

// More columns than this lie on their side
const MOST_UPRIGHT = 8;
const LINE_HEIGHT = 1.35;
// Bold letters are this much wider
const BOLD = 1.1;
// What's above the table on the first page: the logo, the name and the dates
const TOP = 170;
const CHART_LINE = 19;
const CHART = 215;
// Longer than a page has room for, so it goes on to the next one
const MOST_KEPT_LINES = 25;

const styles = StyleSheet.create({
  filters: { marginBottom: 10, color: "#52525b" },
  row: { flexDirection: "row" },
  line: { borderBottomWidth: 0.5, borderBottomColor: "#d4d4d8" },
  strong: { fontWeight: 700 },
  note: { marginTop: 12, color: "#52525b" },
});

/** Text gets smaller and closer with more columns. */
const sizeFor = (count: number): { fontSize: number; padding: number } => {
  if (count <= 5) return { fontSize: 9, padding: 6 };
  if (count <= 10) return { fontSize: 8, padding: 4 };
  return { fontSize: 7, padding: 3 };
};

/** Words get more room than numbers. */
const widthsOf = (columns: TReportColumn[], width: number): number[] => {
  const weights = columns.map((column) => (column.kind === "text" ? 2 : 1.2));
  const all = weights.reduce((sum, weight) => sum + weight, 0);
  return weights.map((weight) => (weight / all) * width);
};

type TLayout = ReturnType<typeof layoutOf>;

const layoutOf = (columns: TReportColumn[], width: number) => {
  const { fontSize, padding } = sizeFor(columns.length);
  const widths = widthsOf(columns, width);
  // How much text fits on a line of each, in font sizes
  const rooms = widths.map((own) => (own - 2 * padding) / fontSize);
  const linesOf = (texts: string[]) =>
    Math.max(...texts.map((text, index) => (text ? lineCount(text, rooms[index]) : 1)));
  return {
    fontSize,
    rooms,
    cells: columns.map((column, index) => ({
      width: widths[index],
      paddingVertical: padding - 1,
      paddingHorizontal: padding,
      textAlign: isNumber(column) ? ("right" as const) : ("left" as const),
    })),
    linesOf,
    heightOf: (texts: string[]) => linesOf(texts) * fontSize * LINE_HEIGHT + 2 * (padding - 1) + 0.5,
  };
};

/**
 * The rows of each page. Without this the PDF measures all rows that are left again for every page, and a thousand
 * of them take minutes. The heights are a guess on the high side. A page that's too full still goes on by itself.
 */
const pagesOf = (rows: string[][], { heightOf }: TLayout, first: number, others: number): string[][][] => {
  const pages: string[][][] = [[]];
  let left = first;
  for (const row of rows) {
    const height = heightOf(row);
    if (height > left && (pages.length === 1 || pages[pages.length - 1].length > 0)) {
      pages.push([]);
      left = others;
    }
    pages[pages.length - 1].push(row);
    left -= height;
  }
  return pages;
};

/** Writes the cells of a row. The same value comes back many times, and asking `Intl` for its text is slow. */
const writer = (
  columns: TReportColumn[],
  { rooms }: TLayout,
  language: TDocumentLanguage
): ((row: TCell[]) => string[]) => {
  const isNarrow = columns.length > MOST_UPRIGHT;
  const known = columns.map(() => new Map<TCell, string>());
  return (row) =>
    columns.map((column, index) => {
      const value = row[index] ?? null;
      const text = known[index].get(value) ?? cutWords(formatCell(value, column, language, isNarrow), rooms[index]);
      known[index].set(value, text);
      return text;
    });
};

type TTableProps = {
  layout: TLayout;
  accent: string;
  head: string[];
  rows: string[][];
  /** Only under the last page */
  totals?: string[];
};

const Table = ({ layout, accent, head, rows, totals }: TTableProps) => {
  const cells = (texts: string[]) =>
    texts.map((text, index) => (
      <Text key={index} style={layout.cells[index]}>
        {text}
      </Text>
    ));
  return (
    <View style={{ fontSize: layout.fontSize, lineHeight: LINE_HEIGHT }}>
      <View style={[styles.row, styles.strong, { backgroundColor: accent, color: readableOn(accent) }]} fixed>
        {cells(head)}
      </View>
      {rows.map((texts, index) => (
        <View key={index} style={[styles.row, styles.line]} wrap={layout.linesOf(texts) > MOST_KEPT_LINES}>
          {cells(texts)}
        </View>
      ))}
      {totals ? (
        <View style={[styles.row, styles.strong, { borderTopWidth: 1.5, borderTopColor: accent }]} wrap={false}>
          {cells(totals)}
        </View>
      ) : null}
    </View>
  );
};

const writeFilter = ({ label, op, value }: z.infer<typeof filterSchema>, language: TDocumentLanguage): string => {
  const kind = typeof value === "number" ? "minutes" : ["after", "before"].includes(op) ? "date" : "text";
  const written = formatCell(value, { label, kind }, language);
  return REPORT_TEXTS[language].filter[op].replace("{field}", () => label).replace("{value}", () => written);
};

/** About how high the drawing is. */
const chartHeight = ({ chart }: TReport): number => {
  if (!chart) return 0;
  return chart.kind === "bars" && !chart.time ? (chart.bars.length + 2) * CHART_LINE : CHART;
};

const Body = ({ data, style, language, format }: TBodyProps<TReport>) => {
  const { columns, chart, filters, scope } = data;
  const text = REPORT_TEXTS[language];
  const isWide = columns.length > MOST_UPRIGHT;
  const { width, height } = pageRoom(style, isWide);
  const layout = layoutOf(columns, width);
  const write = writer(columns, layout, language);
  const head = columns.map(({ label }, index) => cutWords(label, layout.rooms[index] / BOLD, "-"));
  // The head and the totals are bold, which is a little wider
  const room = height - 1.2 * layout.heightOf(head);
  const [totals, rows] = [write(data.totals), data.rows.map(write)];
  const filterText = filters.map((filter) => writeFilter(filter, language)).join("\n");
  const top = TOP + chartHeight(data) + (filterText ? lineCount(filterText, width / 10) * 15 + 10 : 0);
  const pages = pagesOf(rows, layout, room - top, room);
  const dates =
    data.first && data.last
      ? [...new Set([data.first, data.last].map(format.date))].join(" – ")
      : text.as_of.replace("{date}", () => format.date(data.today));
  return (
    <>
      {pages.map((shown, index) => {
        const isLast = index === pages.length - 1;
        return (
          <DocumentPage key={index} style={style} language={language} isWide={isWide} hasHeader={index === 0}>
            {index === 0 ? (
              <>
                <DocumentHeading style={style} title={data.name}>
                  {dates}
                </DocumentHeading>
                {filterText ? <Text style={styles.filters}>{filterText}</Text> : null}
                {chart ? (
                  <ReportChart
                    chart={chart}
                    width={width}
                    accent={style.accent_color}
                    language={language}
                    text={text}
                  />
                ) : null}
                {rows.length ? null : <Text>{text.nothing}</Text>}
              </>
            ) : null}
            {shown.length ? (
              <Table
                layout={layout}
                accent={style.accent_color}
                head={head}
                rows={shown}
                totals={isLast ? totals : undefined}
              />
            ) : null}
            {isLast && scope ? (
              <Text style={styles.note}>
                {text.scope.replace("{seen}", String(scope.seen)).replace("{all}", String(scope.all))}
              </Text>
            ) : null}
          </DocumentPage>
        );
      })}
    </>
  );
};

/** A report the way it looks in the app, with all of its rows. */
export const report: TDocumentTemplate<TReport> = { schema, title: ({ name }) => name, Body };
