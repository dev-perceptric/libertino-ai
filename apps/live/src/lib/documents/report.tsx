/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

/* oxlint-disable react/no-array-index-key -- a document is drawn once, nothing moves */
import { StyleSheet, Text, View } from "@react-pdf/renderer";
import { z } from "zod";
import { lineCount } from "./measure";
import { DocumentHeading, DocumentPage, readableOn } from "./parts";
import { chartSchema, ReportChart } from "./report-chart";
import { cellSchema, columnSchema, formatCell, isNumber } from "./report-format";
import type { TReportColumn } from "./report-format";
import { REPORT_TEXTS } from "./texts/report";
import { daySchema } from "./types";
import type { TBodyProps, TDocumentTemplate } from "./types";

const schema = z.strictObject({
  name: z.string(),
  /** The days it's about. Without them it's about the day it was made */
  first: daySchema.nullable(),
  last: daySchema.nullable(),
  today: daySchema,
  /** In words, such as "Client: Bakery" */
  filters: z.array(z.string()),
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
const MARGINS = 96;
const PAGES = { A4: [595, 842], LETTER: [612, 792] } as const;
const MOST_KEPT_LINES = 12;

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
const shareOf = (columns: TReportColumn[]): number[] => {
  const weights = columns.map((column) => (column.kind === "text" ? 2 : 1.2));
  const all = weights.reduce((sum, weight) => sum + weight, 0);
  return weights.map((weight) => weight / all);
};

type TTableProps = Pick<TBodyProps<TReport>, "data" | "style" | "language"> & { width: number };

/** The rows in pages of their own size. Each has the head on top. */
const Table = ({ data, style, language, width }: TTableProps) => {
  const { columns, rows, totals } = data;
  const { fontSize, padding } = sizeFor(columns.length);
  const widths = shareOf(columns).map((share) => share * width);
  const cells = columns.map((column, index) => ({
    width: widths[index],
    paddingVertical: padding - 1,
    paddingHorizontal: padding,
    textAlign: isNumber(column) ? ("right" as const) : ("left" as const),
  }));
  const isLong = (texts: string[]) =>
    texts.some((text, index) => text.length > 60 && lineCount(text, (widths[index] - 2 * padding) / fontSize) > MOST_KEPT_LINES);
  const body = rows.map((row) => columns.map((column, index) => formatCell(row[index] ?? null, column, language)));
  return (
    <View style={{ fontSize, lineHeight: 1.35 }}>
      <View
        style={[
          styles.row,
          styles.strong,
          { backgroundColor: style.accent_color, color: readableOn(style.accent_color) },
        ]}
        fixed
      >
        {columns.map(({ label }, index) => (
          <Text key={index} style={cells[index]}>
            {label}
          </Text>
        ))}
      </View>
      {body.map((texts, rowIndex) => (
        <View key={rowIndex} style={[styles.row, styles.line]} wrap={isLong(texts)}>
          {texts.map((text, index) => (
            <Text key={index} style={cells[index]}>
              {text}
            </Text>
          ))}
        </View>
      ))}
      <View style={[styles.row, styles.strong, { borderTopWidth: 1.5, borderTopColor: style.accent_color }]} wrap={false}>
        {columns.map((column, index) => (
          <Text key={index} style={cells[index]}>
            {formatCell(totals[index] ?? null, column, language)}
          </Text>
        ))}
      </View>
    </View>
  );
};

const Body = ({ data, style, language, format }: TBodyProps<TReport>) => {
  const text = REPORT_TEXTS[language];
  const isWide = data.columns.length > MOST_UPRIGHT;
  const width = PAGES[style.page_size][isWide ? 1 : 0] - MARGINS;
  const dates =
    data.first && data.last
      ? [...new Set([data.first, data.last].map(format.date))].join(" – ")
      : text.as_of.replace("{date}", () => format.date(data.today));
  return (
    <DocumentPage style={style} language={language} isWide={isWide}>
      <DocumentHeading style={style} title={data.name}>
        {dates}
      </DocumentHeading>
      {data.filters.length ? (
        <Text style={styles.filters}>{`${text.filters}: ${data.filters.join("; ")}`}</Text>
      ) : null}
      {data.chart ? (
        <ReportChart chart={data.chart} width={width} accent={style.accent_color} language={language} text={text} />
      ) : null}
      {data.rows.length ? (
        <Table data={data} style={style} language={language} width={width} />
      ) : (
        <Text>{text.nothing}</Text>
      )}
      {data.scope ? (
        <Text style={styles.note}>
          {text.scope.replace("{seen}", String(data.scope.seen)).replace("{all}", String(data.scope.all))}
        </Text>
      ) : null}
    </DocumentPage>
  );
};

/** A report the way it looks in the app, with all of its rows. */
export const report: TDocumentTemplate<TReport> = { schema, title: ({ name }) => name, Body };
