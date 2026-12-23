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
import { COMMON_TEXTS } from "./texts/common";
import type { TDocumentStyle } from "./types";

export const INK = "#18181b";
const MUTED = "#52525b";
const LINE = "#d4d4d8";
const WHITE = "#ffffff";

// A row that's kept in one piece has to fit on a page
const LONGEST_KEPT_TEXT = 1000;

const FOOTER_LINE = 11;
const MOST_FOOTER_LINES = 12;

const styles = StyleSheet.create({
  page: { paddingTop: 48, paddingHorizontal: 48, fontSize: 10, color: INK },
  // A line height counts from the font size beside it, never from an inherited one
  content: { fontSize: 10, lineHeight: 1.45 },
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
    fontSize: 8,
    color: MUTED,
  },
  footerText: {
    flex: 1,
    fontSize: 8,
    lineHeight: 1.35,
    paddingRight: 24,
    maxLines: MOST_FOOTER_LINES,
    textOverflow: "ellipsis",
  },
  // Never under a line height: react-pdf multiplies it twice for a text it draws per page, and drops the text
  pageNumber: { width: 110, textAlign: "right" },
  title: { fontSize: 22, lineHeight: 1.25, fontWeight: 700, marginBottom: 4 },
  subtitle: { color: MUTED },
  heading: { paddingBottom: 18, marginBottom: 18, borderBottomWidth: 2 },
  table: { marginTop: 12 },
  row: { flexDirection: "row" },
  head: { fontWeight: 700, fontSize: 9 },
  bodyRow: { borderBottomWidth: 0.75, borderBottomColor: LINE },
  cell: { paddingVertical: 6, paddingHorizontal: 8 },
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

export type TDocumentPageProps = { style: TDocumentStyle; language: TDocumentLanguage; children: ReactNode };

/** Room at the bottom of each page, about 90 letters fit on a line of the footer. */
const footerSpace = (footer: string): number => {
  const lines = footer.split("\n").reduce((sum, line) => sum + Math.max(1, Math.ceil(line.length / 90)), 0);
  return 56 + Math.min(lines, MOST_FOOTER_LINES) * FOOTER_LINE;
};

/** Pages with the logo or name on the first one, and the footer and page number on each. */
export const DocumentPage = ({ style, language, children }: TDocumentPageProps) => (
  <Page
    size={style.page_size}
    style={[styles.page, { fontFamily: fontStack(style.font, language), paddingBottom: footerSpace(style.footer) }]}
  >
    <View style={styles.header}>
      {style.logo ? <Image src={style.logo} style={styles.logo} /> : <Text style={styles.name}>{style.name}</Text>}
    </View>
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

/** A table that repeats its head on each page and keeps a row in one piece. */
export const LineTable = ({ style, columns, rows }: TLineTableProps) => (
  <View style={styles.table}>
    <View
      style={[styles.row, styles.head, { backgroundColor: style.accent_color, color: readableOn(style.accent_color) }]}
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
        wrap={row.some((text) => text.length > LONGEST_KEPT_TEXT)}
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
