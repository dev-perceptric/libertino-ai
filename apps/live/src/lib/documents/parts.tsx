/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

/* oxlint-disable react/no-array-index-key -- a document is drawn once, nothing moves */
import { Image, Page, StyleSheet, Text, View } from "@react-pdf/renderer";
import type { ReactNode } from "react";
import { fontStack } from "./fonts";
import type { TDocumentLanguage } from "./format";
import { lineCount } from "./measure";
import { COMMON_TEXTS } from "./texts/common";
import type { TDocumentStyle } from "./types";

export const INK = "#18181b";
const MUTED = "#52525b";
const LINE = "#d4d4d8";
const WHITE = "#ffffff";

const TEXT_SIZE = 10;
const CELL_PADDING = 8;
// Between the margins of an A4 page, the narrower one
const CONTENT_WIDTH = 499;

// A row that's kept in one piece has to fit on a page, or the rest of its text is lost. A page has room for about
// 40 lines, and 35 above the longest footer. The count is a guess, so this stays well below.
const MOST_KEPT_LINES = 18;

const FOOTER_SIZE = 8;
const FOOTER_LINE = 11;
const MOST_FOOTER_LINES = 12;
const FOOTER_GAP = 24;
const PAGE_NUMBER_WIDTH = 110;

const styles = StyleSheet.create({
  page: {
    paddingTop: 48,
    paddingHorizontal: 48,
    fontSize: TEXT_SIZE,
    color: INK,
    // Every digit as wide as the others. By itself Inter pulls the comma of 27,159.00 under the 7
    fontFeatureSettings: ["tnum"],
  },
  // A line height counts from the font size beside it, never from an inherited one
  content: { fontSize: TEXT_SIZE, lineHeight: 1.45 },
  header: { flexDirection: "row", marginBottom: 28 },
  logo: { maxWidth: 180, maxHeight: 60, objectFit: "contain", objectPosition: "left" },
  name: { fontSize: 14, fontWeight: 700 },
  footer: {
    position: "absolute",
    bottom: 32,
    left: 48,
    right: 48,
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "flex-end",
    borderTopWidth: 0.75,
    borderTopColor: LINE,
    paddingTop: 8,
    fontSize: FOOTER_SIZE,
    color: MUTED,
  },
  footerText: {
    flex: 1,
    fontSize: FOOTER_SIZE,
    lineHeight: 1.35,
    paddingRight: FOOTER_GAP,
    maxLines: MOST_FOOTER_LINES,
    textOverflow: "ellipsis",
  },
  // Never under a line height: react-pdf multiplies it twice for a text it draws per page, and drops the text
  pageNumber: { width: PAGE_NUMBER_WIDTH, textAlign: "right" },
  title: { fontSize: 22, lineHeight: 1.25, fontWeight: 700, marginBottom: 4 },
  subtitle: { color: MUTED },
  heading: { paddingBottom: 18, marginBottom: 18, borderBottomWidth: 2 },
  table: { marginTop: 12 },
  row: { flexDirection: "row" },
  head: { fontWeight: 700, fontSize: 9 },
  bodyRow: { borderBottomWidth: 0.75, borderBottomColor: LINE },
  cell: { paddingVertical: 6, paddingHorizontal: CELL_PADDING },
  totals: { marginTop: 10, marginLeft: "auto", width: "55%" },
  total: { flexDirection: "row", justifyContent: "space-between", paddingVertical: 3, paddingHorizontal: 8 },
  strong: { fontWeight: 700, fontSize: 12, borderTopWidth: 1.5, paddingTop: 6 },
  totalLabel: { flex: 1, paddingRight: 12 },
  note: { marginTop: 22, color: MUTED },
});

const luminance = (color: string): number => {
  const [red, green, blue] = [1, 3, 5].map((at) => {
    const part = Number.parseInt(color.slice(at, at + 2), 16) / 255;
    return part <= 0.04045 ? part / 12.92 : ((part + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
};

const contrast = (one: string, two: string): number => {
  const [light, dark] = [luminance(one), luminance(two)].toSorted((a, b) => b - a);
  return (light + 0.05) / (dark + 0.05);
};

/** White or dark, whichever reads best on this color. */
export const readableOn = (color: string): string => (contrast(color, WHITE) >= contrast(color, INK) ? WHITE : INK);

export type TDocumentPageProps = {
  style: TDocumentStyle;
  language: TDocumentLanguage;
  /** Off for pages that go on with something: they have no logo or name on top. */
  hasHeader?: boolean;
  /** For tables with many columns: the page lies on its side. */
  isWide?: boolean;
  children: ReactNode;
};

/** Room at the bottom of each page. */
const footerSpace = (footer: string): number => {
  const lines = lineCount(footer, (CONTENT_WIDTH - PAGE_NUMBER_WIDTH - FOOTER_GAP) / FOOTER_SIZE);
  return 56 + Math.min(lines, MOST_FOOTER_LINES) * FOOTER_LINE;
};

const PAGE_SIZES = { A4: [595, 842], LETTER: [612, 792] } as const;

/** Between the margins of a page, in points. */
export const pageRoom = (
  { page_size: size, footer }: TDocumentStyle,
  isWide = false
): { width: number; height: number } => {
  const [short, long] = PAGE_SIZES[size];
  const [width, height] = isWide ? [long, short] : [short, long];
  return {
    width: width - 2 * styles.page.paddingHorizontal,
    height: height - styles.page.paddingTop - footerSpace(footer),
  };
};

/** Pages with the logo or name on the first one, and the footer and page number on each. */
export const DocumentPage = ({ style, language, hasHeader = true, isWide, children }: TDocumentPageProps) => (
  <Page
    size={style.page_size}
    orientation={isWide ? "landscape" : "portrait"}
    style={[styles.page, { fontFamily: fontStack(style.font, language), paddingBottom: footerSpace(style.footer) }]}
  >
    {hasHeader ? (
      <View style={styles.header}>
        {style.logo ? <Image src={style.logo} style={styles.logo} /> : <Text style={styles.name}>{style.name}</Text>}
      </View>
    ) : null}
    <View style={styles.content}>{children}</View>
    <View style={styles.footer} fixed>
      <Text style={styles.footerText}>{style.footer}</Text>
      <Text
        style={styles.pageNumber}
        render={({ pageNumber, totalPages }) =>
          COMMON_TEXTS[language].page.replace("{page}", String(pageNumber)).replace("{total}", String(totalPages ?? ""))
        }
      />
    </View>
  </Page>
);

/** The name of the document, above a line in the accent color. */
export const DocumentHeading = ({
  style,
  title,
  children,
}: Pick<TDocumentPageProps, "style"> & { title: string; children?: ReactNode }) => (
  <View style={[styles.heading, { borderBottomColor: style.accent_color }]}>
    <Text style={styles.title}>{title}</Text>
    {children ? <Text style={styles.subtitle}>{children}</Text> : null}
  </View>
);

export type TColumn = {
  label: string;
  /** Share of the width, such as "20%". The columns without one divide the rest. */
  width?: string;
  align?: "left" | "right";
};

const cellStyle = ({ width, align = "left" }: TColumn) => [
  styles.cell,
  width ? { width } : { flexGrow: 1, flexBasis: 0 },
  { textAlign: align },
];

type TLineTableProps = Pick<TDocumentPageProps, "style"> & {
  columns: TColumn[];
  /** One text per column. A long one can hold line breaks. */
  rows: string[][];
};

/** How much text fits on a line of each column, in font sizes. */
const roomPerColumn = (columns: TColumn[]): number[] => {
  const shares = columns.map(({ width }) => (width ? Number.parseFloat(width) / 100 : undefined));
  const left = 1 - shares.reduce<number>((sum, share) => sum + (share ?? 0), 0);
  const flexible = left / shares.filter((share) => share === undefined).length;
  return shares.map((share) => Math.max((share ?? flexible) * CONTENT_WIDTH - 2 * CELL_PADDING, TEXT_SIZE) / TEXT_SIZE);
};

/** A table that repeats its head on each page and keeps a row in one piece, unless it's very long. */
export const LineTable = ({ style, columns, rows }: TLineTableProps) => {
  const room = roomPerColumn(columns);
  return (
    <View style={styles.table}>
      <View
        style={[
          styles.row,
          styles.head,
          { backgroundColor: style.accent_color, color: readableOn(style.accent_color) },
        ]}
        fixed
      >
        {columns.map((column, index) => (
          <Text key={index} style={cellStyle(column)}>
            {column.label}
          </Text>
        ))}
      </View>
      {rows.map((row, rowIndex) => (
        <View
          key={rowIndex}
          style={[styles.row, styles.bodyRow]}
          wrap={row.some((text, index) => lineCount(text, room[index]) > MOST_KEPT_LINES)}
        >
          {columns.map((column, index) => (
            <Text key={index} style={cellStyle(column)}>
              {row[index]}
            </Text>
          ))}
        </View>
      ))}
    </View>
  );
};

type TTotalsProps = Pick<TDocumentPageProps, "style"> & {
  rows: { label: string; amount: string; strong?: boolean }[];
};

/** Sums at the right, under a table. They stay together. */
export const Totals = ({ style, rows }: TTotalsProps) => (
  <View style={styles.totals} wrap={false}>
    {rows.map(({ label, amount, strong }, index) => (
      <View
        key={index}
        style={strong ? [styles.total, styles.strong, { borderTopColor: style.accent_color }] : styles.total}
      >
        <Text style={styles.totalLabel}>{label}</Text>
        <Text>{amount}</Text>
      </View>
    ))}
  </View>
);

export const Note = ({ children }: { children: ReactNode }) => (
  <View style={styles.note}>{typeof children === "string" ? <Text>{children}</Text> : children}</View>
);
