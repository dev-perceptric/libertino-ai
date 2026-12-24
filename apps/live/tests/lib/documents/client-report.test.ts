/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

/* oxlint-disable no-await-in-loop -- one drawing after the other, as in the app */
import { PDFParse } from "pdf-parse";
import { describe, expect, it } from "vitest";
import { LANGUAGES } from "@/lib/documents/format";
import type { TDocumentLanguage } from "@/lib/documents/format";
import { renderDocument } from "@/lib/documents/render";
import { CLIENT_REPORT_TEXTS } from "@/lib/documents/texts/client-report";

const STYLE = {
  name: "Northside",
  logo: "",
  accent_color: "#0f766e",
  font: "inter",
  page_size: "A4",
  footer: "Northside, Main Street 1",
};

const FULL = {
  as_of: "2027-01-04",
  agency: "Northside",
  client: "Bakery",
  first_day: "2026-12-01",
  last_day: "2026-12-31",
  text: "The new homepage is live.\nNext up is the shop.",
  parts: [
    { key: "done", items: [{ id: "a", name: "Homepage", project: "Site", date: "2026-12-10" }] },
    {
      key: "coming",
      items: [
        { id: "b", name: "Shop page", project: "Site", date: "2027-01-15", status: "in_progress" },
        { id: "c", name: "Photos", project: "Site", date: null, status: "received" },
      ],
    },
    { key: "milestones", items: [{ id: "d", name: "Launch", date: "2027-01-20", is_done: false }] },
    { key: "reviews", items: [{ id: "e", name: "Logo", date: "2026-12-18" }] },
    {
      key: "hours",
      budgets: [
        {
          id: "f",
          name: "Website",
          kind: "one_off",
          first: null,
          last: null,
          currency: "USD",
          lines: [
            {
              name: "Design",
              billing: "hours",
              used_minutes: 360,
              used_so_far_minutes: 600,
              available_minutes: 2400,
              left_minutes: 1800,
              extra_minutes: 0,
              money: { agreed: "4000.00", used: "1000.00", left: "3000.00" },
            },
            { name: "Building", billing: "fixed", money: { agreed: "6000.00", invoiced: "2500.00" } },
          ],
        },
      ],
    },
    {
      key: "invoices",
      items: [
        {
          id: "g",
          kind: "invoice",
          number: "INV-2026-0042",
          date: "2026-12-22",
          due_date: "2027-01-21",
          currency: "USD",
          total: "4840.00",
          still_to_pay: "4840.00",
          state: "to_pay",
        },
        {
          id: "h",
          kind: "credit_note",
          number: "CN-0001",
          date: "2026-12-23",
          currency: "USD",
          total: "-121.00",
          corrects_number: "INV-2026-0041",
        },
      ],
    },
  ],
};

const { currency: _, ...budget } = FULL.parts[4].budgets![0];
const PLAIN = {
  ...FULL,
  parts: [
    ...FULL.parts.slice(0, 4),
    {
      key: "hours",
      budgets: [{ ...budget, lines: budget.lines.map(({ money: _money, ...line }) => line) }],
    },
  ],
};

const draw = (data: Record<string, unknown> = FULL, language = "en") =>
  renderDocument({ template: "client_report", language, style: STYLE, data });

const read = async (pdf: Buffer) => {
  const { pages } = await new PDFParse(new Uint8Array(pdf)).getText();
  return pages.map(({ text }) => text);
};

describe("a report for a client", () => {
  it("says which parts are about the day it was made", async () => {
    const text = (await read(await draw())).join("\n");
    // What's coming, reviews, hours and invoices. What was finished in the period doesn't change
    expect(text.match(/As of January 4, 2027/g)).toHaveLength(4);
    const done = text.slice(text.indexOf("What we finished"), text.indexOf("What's coming"));
    expect(done).not.toContain("As of");
    const { as_of: _day, ...without } = FULL;
    expect((await read(await draw(without))).join("\n")).not.toContain("As of");
  });

  it("has every part of the full copy", async () => {
    const text = (await read(await draw())).join("\n");
    for (const part of [
      "Report for Bakery",
      "December 1, 2026 – December 31, 2026",
      "The new homepage is live.",
      "What we finished",
      "Homepage",
      "What's coming",
      "Shop page",
      "In progress",
      "Launch",
      "Logo",
      "Website",
      "6 hr",
      "10 hr",
      "40 hr",
      "30 hr",
      "$4,000.00",
      "$6,000.00",
      "Invoiced $2,500.00",
      "INV-2026-0042",
      "$4,840.00",
      "Credit note CN-0001",
    ])
      expect(text).toContain(part);
    expect(text).not.toMatch(/NaN|undefined|null|Extra|Draft/);
  });

  it("has no amount in the plain copy", async () => {
    const text = (await read(await draw(PLAIN))).join("\n");
    expect(text).toContain("30 hr");
    expect(text).not.toMatch(/\$|4,000|INV-|Invoice|NaN|undefined/);
  });

  it("says that a draft is a draft", async () => {
    const [page] = await read(await draw({ ...PLAIN, is_draft: true }));
    expect(page).toContain("Draft");
  });

  it("names the month of a retainer, and hours on top", async () => {
    const [line] = budget.lines;
    const month = { ...budget, kind: "retainer", first: "2026-12-01", last: "2026-12-31" };
    const over = { ...line, used_minutes: 2640, used_so_far_minutes: 2400, left_minutes: 0, extra_minutes: 240 };
    const parts = [{ key: "hours", budgets: [{ ...month, lines: [over] }] }];
    const text = (await read(await draw({ ...PLAIN, text: "", parts }))).join("\n");
    for (const part of ["December 1, 2026 – December 31, 2026", "Extra", "4 hr"]) expect(text).toContain(part);
  });

  it("goes on over pages, with the rest counted", async () => {
    const items = Array.from({ length: 60 }, (_item, index) => ({
      id: String(index),
      name: `Page ${index}`,
      project: "Site",
      date: "2026-12-10",
    }));
    const pages = await read(await draw({ ...PLAIN, parts: [{ key: "done", items, more: 12 }] }));
    expect(pages.length).toBeGreaterThan(1);
    expect(pages.join("\n")).toContain("Page 59");
    expect(pages.join("\n")).toContain("And 12 more");
    // The head of the table is on each page
    for (const page of pages) expect(page).toContain("Project");
  });

  it("refuses a field nobody thought of", async () => {
    await expect(draw({ ...PLAIN, waiting_minutes: 480 })).rejects.toThrow("invalid_document");
    const parts = [{ key: "done", items: [{ ...FULL.parts[0].items![0], cost: "45.00" }] }];
    await expect(draw({ ...PLAIN, parts })).rejects.toThrow("invalid_document");
  });

  it("is written in every language, without leftovers", async () => {
    for (const language of Object.keys(LANGUAGES) as TDocumentLanguage[]) {
      const texts = CLIENT_REPORT_TEXTS[language];
      expect(Object.values(texts).every(Boolean), language).toBe(true);
      expect(texts.title, language).toContain("{client}");
      expect(texts.more, language).toContain("{count}");
      const text = (await read(await draw(FULL, language))).join("\n");
      expect(text, language).toContain("Bakery");
      expect(text, language).not.toMatch(/NaN|undefined|[{}]/);
    }
  }, 60_000);
});
