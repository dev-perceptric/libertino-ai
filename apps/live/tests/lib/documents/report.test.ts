/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

/* oxlint-disable no-await-in-loop -- one drawing after the other, as in the app */
import { PDFParse } from "pdf-parse";
import { describe, expect, it } from "vitest";
import { LANGUAGES } from "@/lib/documents/format";
import { renderDocument } from "@/lib/documents/render";
import { REPORT_TEXTS } from "@/lib/documents/texts/report";

const STYLE = {
  name: "Northside",
  logo: "",
  accent_color: "#0f766e",
  font: "inter",
  page_size: "A4",
  footer: "",
};

const BARS = [
  { label: "Bakery", value: 600, parts: [] },
  { label: "Lumen", value: 300, parts: [] },
];

const REPORT = {
  name: "Hours by client",
  first: "2026-12-01",
  last: "2026-12-31",
  today: "2026-12-31",
  filters: [
    { label: "Client", op: "is", value: "Bakery, Lumen" },
    { label: "Date", op: "after", value: "2026-12-05" },
    { label: "Hours", op: "more", value: 90 },
    { label: "Person", op: "is_not", value: "Ben Diaz" },
  ] as { label: string; op: string; value: string | number }[],
  chart: { kind: "bars", label: "Hours", unit: "minutes", total: 900, bars: BARS } as Record<string, unknown> | null,
  columns: [
    { label: "Client", kind: "text" },
    { label: "Month", kind: "time", unit: "month" },
    { label: "Hours", kind: "minutes" },
    { label: "Billable share", kind: "share" },
    { label: "Worth", kind: "money" },
  ],
  rows: [
    ["Bakery", "2026-12-01", 600, 0.5, [{ currency: "USD", amount: "1000.00" }]],
    ["Lumen", "2026-12-01", 300, null, [{ currency: "EUR", amount: "250.50" }]],
  ],
  totals: [
    "Total",
    null,
    900,
    0.333,
    [
      { currency: "USD", amount: "1000.00" },
      { currency: "EUR", amount: "250.50" },
    ],
  ],
  scope: null as { seen: number; all: number } | null,
};

const draw = (data: Partial<typeof REPORT> = {}, language = "en") =>
  renderDocument({ template: "report", language, style: STYLE, data: { ...REPORT, ...data } });

const read = async (pdf: Buffer) => {
  const { pages } = await new PDFParse(new Uint8Array(pdf)).getText();
  return pages.map(({ text }) => text);
};

type TDrawnPage = { getTextContent: () => Promise<{ items: { str: string; width: number }[] }> };

/** How wide the texts like this are on the first page. */
const widthsOf = async (pdf: Buffer, pattern: RegExp): Promise<number[]> => {
  const parser = new PDFParse(new Uint8Array(pdf)) as unknown as {
    load: () => Promise<{ getPage: (page: number) => Promise<TDrawnPage> }>;
  };
  const page = await (await parser.load()).getPage(1);
  const { items } = await page.getTextContent();
  return items.filter(({ str }) => pattern.test(str)).map(({ width }) => width);
};

describe("a report", () => {
  it("has its name, dates, filters, chart, rows and total", async () => {
    const text = (await read(await draw({ scope: { seen: 4, all: 9 } }))).join("\n");
    for (const part of [
      "Hours by client",
      "December 1, 2026 – December 31, 2026",
      "Client: Bakery, Lumen",
      "Date: after Dec 5, 2026",
      "Hours: more than 1 hr 30 min",
      "Person: not Ben Diaz",
      "December 2026",
      "10 hr",
      "50%",
      "$1,000.00",
      "€250.50",
      "15 hr",
      "33.3%",
      "You see 4 of 9 projects.",
    ])
      expect(text).toContain(part);
  });

  it("gives every digit the same room, so a comma doesn't end up under the 7 before it", async () => {
    const amounts = ["27159.00", "16637.50", "11111.11"];
    const rows = amounts.map((amount) => ["Bakery", "2026-12-01", 60, 0.5, [{ currency: "USD", amount }]]);
    const widths = await widthsOf(await draw({ rows: rows as never }), /^\$\d\d,\d{3}\.\d\d$/);
    expect(widths).toHaveLength(3);
    expect(new Set(widths.map((width) => width.toFixed(1))).size).toBe(1);
  });

  it("is about the day it was made without a period", async () => {
    const text = (await read(await draw({ first: null, last: null } as never))).join("\n");
    expect(text).toContain("As of December 31, 2026");
  });

  it("draws every kind of chart", async () => {
    const time = ["2026-10-01", "2026-11-01", "2026-12-01"].map((label, index) => ({
      label,
      value: index * 100,
      parts: [
        { label: "Design", value: index * 60 },
        { label: "Building", value: index * 40 },
      ],
    }));
    const many = Array.from({ length: 30 }, (_, index) => ({
      label: `Client ${index}`,
      value: 100 - index,
      parts: [],
    }));
    const charts = [
      { kind: "number", bars: [] },
      { kind: "bars", bars: many, rest: { count: 5, value: 50 } },
      { kind: "bars", time: "month", bars: time },
      { kind: "line", time: "month", bars: time },
      { kind: "line", time: "month", bars: time.slice(0, 1) },
      { kind: "stacked", time: "month", bars: time },
      { kind: "stacked", bars: time.map(({ value, parts }, index) => ({ label: `Client ${index}`, value, parts })) },
      { kind: "donut", bars: many },
      { kind: "donut", bars: BARS.slice(0, 1) },
    ];
    for (const chart of charts) {
      const [page] = await read(await draw({ chart: { label: "Hours", unit: "minutes", total: 900, ...chart } }));
      expect(page).toContain("Bakery");
      expect(page).not.toContain("NaN");
    }
    const [bars] = await read(await draw({ chart: { label: "Hours", unit: "minutes", total: 900, ...charts[1] } }));
    // 18 of the 30 that are drawn as one, and 5 the report left out
    expect(bars).toContain("And 23 more");
  });

  it("names the amounts a chart leaves out", async () => {
    const others = [{ currency: "EUR", amount: "980.00" }];
    const money = { label: "Worth", unit: "money", currency: "USD", others, total: 900 };
    for (const chart of [
      { ...money, kind: "number", bars: [] },
      { ...money, kind: "bars", bars: BARS },
    ]) {
      const [page] = await read(await draw({ chart } as never));
      expect(page).toContain("+ €980.00");
    }
  });

  it("has no strange numbers when it's empty", async () => {
    const nothing = { rows: [], totals: ["Total", null, 0, null, []], filters: [] };
    for (const kind of ["number", "bars", "line", "stacked", "donut"]) {
      const chart = { kind, label: "Hours", unit: "minutes", total: 0, bars: [] };
      const zero = { ...chart, bars: [{ label: "Bakery", value: 0, parts: [{ label: "Design", value: 0 }] }] };
      for (const one of [chart, zero]) {
        const text = (await read(await draw({ ...nothing, chart: one } as never))).join("\n");
        expect(text).toContain("Nothing in this period.");
        expect(text).not.toMatch(/NaN|Infinity|undefined|null/);
      }
    }
  });

  it("holds a thousand rows of fifteen columns, with the head on each page", async () => {
    const labels = ["Abteilungsverantwortliche", "Abrechnungszeitraum", "Kundenansprechpartner"];
    const columns = Array.from({ length: 15 }, (_, index) => ({
      label: labels[index] ?? `Abrechenbare Stunden ${index}`,
      kind: index < 3 ? "text" : "minutes",
    }));
    const rows = Array.from({ length: 1000 }, (_, row) =>
      columns.map((_column, index) => (index < 3 ? `Zeile ${row} mit Text` : row * index))
    );
    const started = Date.now();
    const pdf = await draw({ columns, rows, totals: ["Gesamt", ...Array(14).fill(null)], chart: null } as never, "de");
    console.info(`1,000 rows of 15 columns: ${(Date.now() - started) / 1000} s, ${pdf.length} bytes`);
    expect(pdf.length).toBeLessThan(2 * 1024 * 1024);
    const pages = await read(pdf);
    for (const page of pages) expect(page.replaceAll(/[\s-]/g, "")).toContain("Abrechnungszeitraum");
    expect(pages.join("\n")).toContain("Zeile 999");
  }, 120_000);

  it("refuses a field it doesn't know", async () => {
    await expect(draw({ cost: "12.00" } as never)).rejects.toMatchObject({ code: "invalid_document" });
  });

  it("has its words in every language", () => {
    expect(Object.keys(REPORT_TEXTS).toSorted()).toEqual(Object.keys(LANGUAGES).toSorted());
    for (const texts of Object.values(REPORT_TEXTS)) {
      expect(texts.as_of).toContain("{date}");
      expect(texts.scope).toMatch(/\{seen\}.*\{all\}|\{all\}.*\{seen\}/);
      expect(texts.more).toContain("{count}");
      expect(Object.values({ ...texts, ...texts.filter }).every(Boolean)).toBe(true);
      expect(Object.values(texts.filter).every((words) => words.includes("{field}"))).toBe(true);
    }
  });
});
