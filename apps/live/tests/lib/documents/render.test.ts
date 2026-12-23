/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

/* oxlint-disable no-await-in-loop -- one drawing after the other, as in the app */
import { createHash } from "node:crypto";
import { PDFParse } from "pdf-parse";
import sharp from "sharp";
import { describe, expect, it } from "vitest";
import { formatFor, LANGUAGES } from "@/lib/documents/format";
import type { TDocumentLanguage } from "@/lib/documents/format";
import { readableOn } from "@/lib/documents/parts";
import { renderDocument } from "@/lib/documents/render";
import { COMMON_TEXTS } from "@/lib/documents/texts/common";
import { SAMPLE_TEXTS } from "@/lib/documents/texts/sample";

const STYLE = {
  name: "Northside Studio",
  logo: "",
  accent_color: "#0f766e",
  font: "inter",
  page_size: "A4",
  footer: "Northside Studio, Main Street 1",
};
const DATA = { date: "2026-12-23", currency: "USD" };

const draw = ({ style, ...document }: Record<string, unknown> = {}) =>
  renderDocument({
    template: "sample",
    language: "en",
    data: DATA,
    ...document,
    style: { ...STYLE, ...(style as object) },
  });

const read = async (pdf: Buffer) => {
  const parser = new PDFParse(new Uint8Array(pdf));
  const { pages } = await parser.getText();
  return pages.map(({ text }) => text);
};

// Lines end anywhere in Chinese and Japanese, and the reader puts spaces in between
const plain = (text: string) => text.normalize("NFKC").replace(/\s+/g, "");

const rows = (page: string) => page.match(/Round \d+/g)?.length ?? 0;

const lines = (count: number) =>
  Array.from({ length: count }, (_, index) => ({
    description: `Round ${index + 1} of the homepage design, with notes on what changed since the last version`,
    quantity: "1",
    amount: `${1000 + index}.50`,
  }));

describe("the sample document", () => {
  it.each(Object.keys(LANGUAGES) as TDocumentLanguage[])("draws in %s", async (language) => {
    const pages = await read(await draw({ language }));
    expect(pages).toHaveLength(1);
    const text = plain(pages[0]);
    const { title, intro, points, link, description, quantity, amount, total, note } = SAMPLE_TEXTS[language];
    for (const part of [
      title,
      intro,
      ...points,
      link,
      description,
      quantity,
      amount,
      total,
      note,
      ...SAMPLE_TEXTS[language].lines,
    ])
      expect(text).toContain(plain(part));
    const format = formatFor(language);
    expect(text).toContain(plain(format.money("4850", "USD")));
    expect(text).toContain(plain(format.date(DATA.date)));
    expect(text).toContain(plain(COMMON_TEXTS[language].page.replace("{page}", "1").replace("{total}", "1")));
  });

  it("has its own words in every language", () => {
    const titles = Object.values(SAMPLE_TEXTS).map(({ title }) => title);
    expect(new Set(titles).size).toBe(22);
    for (const { page } of Object.values(COMMON_TEXTS)) expect(page).toMatch(/\{page\}.*\{total\}/);
  });

  it("repeats the table head and never splits a line", async () => {
    const pages = await read(await draw({ data: { ...DATA, lines: lines(80), total: "83200.00" } }));
    expect(pages.length).toBeGreaterThan(2);
    for (const page of pages.slice(0, -1)) expect(page).toContain("Quantity");
    const all = pages.join("\n");
    for (let index = 0; index < 80; index += 1) {
      const amount = formatFor("en").money(`${1000 + index}.50`, "USD");
      expect(all.split(amount)).toHaveLength(2);
      // The amount is on the page where its line starts
      const page = pages.find((text) => text.includes(`Round ${index + 1} of the`));
      expect(page).toContain(amount);
    }
    pages.forEach((page, index) => expect(page).toContain(`Page ${index + 1} of ${pages.length}`));
    expect(all).toContain("$83,200.00");
  });

  it("shows every word of a line that is longer than a page", async () => {
    const words = Array.from({ length: 2500 }, (_, index) => `w${index}x`);
    const pages = await read(
      await draw({
        data: { ...DATA, total: "5.00", lines: [{ description: words.join(" "), quantity: "1", amount: "5.00" }] },
      })
    );
    const all = pages.join(" ");
    expect(words.filter((word) => !all.includes(word))).toEqual([]);
  });

  it.each([25, 60, 90])("shows every line of a description of %i short lines", async (count) => {
    const notes = Array.from({ length: count }, (_, index) => `q${index}q`);
    const pages = await read(
      await draw({
        data: {
          ...DATA,
          total: "5.00",
          lines: [...lines(3), { description: notes.join("\n"), quantity: "1", amount: "5.00" }],
        },
      })
    );
    const all = pages.join(" ");
    expect(notes.filter((note) => !all.includes(note))).toEqual([]);
  });

  it("shows every letter of a long description without spaces or in wide letters", async () => {
    const words = Array.from({ length: 160 }, (_, index) => `第${index}回の`);
    for (const description of [words.join(""), words.join("\n"), "W".repeat(990)]) {
      const pages = await read(
        await draw({ data: { ...DATA, total: "5.00", lines: [{ description, quantity: "1", amount: "5.00" }] } })
      );
      const all = plain(pages.join(""));
      if (description.startsWith("W")) expect(all.split("W")).toHaveLength(991);
      else expect(words.filter((word) => !all.includes(word))).toEqual([]);
    }
  });

  it("breaks no word of a mixed alphabet, and draws no hyphen", async () => {
    const description = "Łódź İğdır Přerov Đường Größe Żółć Київ ".repeat(12).trim();
    const [page] = await read(
      await draw({ data: { ...DATA, total: "1", lines: [{ description, quantity: "1", amount: "1" }] } })
    );
    const words = page.split(/\s+/);
    for (const word of new Set(description.split(" ")))
      expect(words.filter((other) => other === word)).toHaveLength(12);
  });

  it("shows the footer on each page, and the name without a logo", async () => {
    const pages = await read(await draw({ data: { ...DATA, lines: lines(60), total: "1" } }));
    for (const page of pages) expect(page).toContain("Main Street 1");
    expect(pages[0].split("Northside Studio").length).toBe(3);
  });

  it("keeps lines close together, also after a page break", async () => {
    const pages = await read(await draw({ data: { ...DATA, lines: lines(52), total: "1" } }));
    // 26 points for a row of one line, 41 for two
    expect(pages.map(rows)).toEqual([12, 16, 16, 8]);
  });

  it("keeps the lines of the footer", async () => {
    const [page] = await read(await draw({ style: { footer: "Line one\nLine two" } }));
    expect(page).toMatch(/Line one\s*\n\s*Line two/);
  });

  it("makes room for a long footer", async () => {
    const footer = Array.from({ length: 11 }, (_, index) => `Footer line ${index + 1}`).join("\n");
    const count = 40;
    const pages = await read(await draw({ style: { footer }, data: { ...DATA, lines: lines(count), total: "1" } }));
    for (const page of pages) for (const line of footer.split("\n")) expect(page).toContain(line);
    const short = await read(await draw({ data: { ...DATA, lines: lines(count), total: "1" } }));
    expect(rows(pages[1])).toBeLessThan(rows(short[1]));
    expect(pages.reduce((sum, page) => sum + rows(page), 0)).toBe(count);
  });

  it("makes room for a footer in wide letters", async () => {
    // One line per row, so every line of the footer counts
    const short = Array.from({ length: 60 }, (_, index) => ({
      description: `Round ${index + 1}`,
      quantity: "1",
      amount: "1",
    }));
    const rowsAbove = async (footer: string) =>
      (await read(await draw({ style: { footer }, data: { ...DATA, lines: short, total: "1" } }))).map(rows);
    // 45 fit on a line
    expect(await rowsAbove("株".repeat(300))).toEqual(await rowsAbove(Array(7).fill("株").join("\n")));
  });

  it("shows the logo in place of the name", async () => {
    const png = await sharp({ create: { width: 40, height: 20, channels: 4, background: "#ff000080" } })
      .png()
      .toBuffer();
    const pdf = await draw({ style: { logo: `data:image/png;base64,${png.toString("base64")}`, footer: "" } });
    expect(pdf.toString("latin1")).toContain("/Subtype /Image");
    expect((await read(pdf))[0]).not.toContain("Northside Studio");
    expect((await draw()).toString("latin1")).not.toContain("/Subtype /Image");
  });

  it("doesn't let a name nobody sees stop the document", async () => {
    const png = await sharp({ create: { width: 40, height: 20, channels: 4, background: "#ff0000" } })
      .png()
      .toBuffer();
    const logo = `data:image/png;base64,${png.toString("base64")}`;
    for (const name of ["סטודיו", "ستوديو", "สตูดิโอ"]) {
      expect((await read(await draw({ style: { logo, name } })))[0]).toContain("Main Street 1");
      await expect(draw({ style: { name } })).rejects.toMatchObject({ code: "unsupported_characters" });
    }
    await expect(draw({ style: { logo, name: "סטודיו", footer: "ไ" } })).rejects.toMatchObject({ characters: "ไ" });
  });

  it("uses the page size and the font", async () => {
    expect((await draw()).toString("latin1")).toMatch(/MediaBox \[0 0 595\.\d+ 841\.\d+\]/);
    const letter = (await draw({ style: { page_size: "LETTER", font: "source_serif" } })).toString("latin1");
    expect(letter).toMatch(/MediaBox \[0 0 612(\.0+)? 792(\.0+)?\]/);
    expect(letter).toContain("SourceSerif4");
    expect((await draw()).toString("latin1")).not.toContain("SourceSerif4");
  });

  it("can be copied and searched, whatever was drawn before", async () => {
    // The comma is made of the curly apostrophe, which lost its character for every later document
    const french = async () => (await read(await draw({ language: "fr" })))[0];
    await draw({
      data: { ...DATA, total: "1000", lines: [{ description: "a, b; c", quantity: "1", amount: "1000" }] },
    });
    expect(await french()).toContain("Rien n’a été envoyé.");
    expect(await french()).toContain("Rien n’a été envoyé.");
  });

  it("gives the same bytes for the same input, whatever was drawn before", async () => {
    const fingerprint = async () =>
      createHash("sha256")
        .update(await draw({ language: "ja" }))
        .digest("hex");
    const first = await fingerprint();
    await draw({ language: "fr", style: { font: "source_serif" } });
    await draw({ language: "zh-TW" });
    expect(await fingerprint()).toBe(first);
  });

  it("writes readable text on any color", () => {
    expect(readableOn("#0f766e")).toBe("#ffffff");
    expect(readableOn("#000000")).toBe("#ffffff");
    expect(readableOn("#fde047")).not.toBe("#ffffff");
    expect(readableOn("#ffffff")).not.toBe("#ffffff");
  });
});

describe("what it refuses", () => {
  const code = async (document: Record<string, unknown>) => {
    try {
      await draw(document);
      return "drawn";
    } catch (error) {
      return (error as { code?: string }).code;
    }
  };

  it("refuses data that doesn't fit the template", async () => {
    for (const data of [
      undefined,
      null,
      "text",
      {},
      { ...DATA, date: "yesterday" },
      { ...DATA, date: "2026-02-31" },
      { ...DATA, currency: "dollars" },
      { ...DATA, lines: [{ description: "a", quantity: "1", amount: "a lot" }], total: "1" },
      { ...DATA, lines: [{ description: "a", quantity: "1", amount: 5 }], total: "1" },
      { ...DATA, lines: lines(1) },
    ])
      expect([data, await code({ data })]).toEqual([data, "invalid_document"]);
  });

  it("refuses a look it can't draw", async () => {
    for (const style of [
      { accent_color: "teal" },
      { font: "comic_sans" },
      { page_size: "A3" },
      { logo: "https://elsewhere.test/logo.png" },
      { logo: "/etc/passwd" },
      { logo: "data:image/svg+xml;base64,PHN2Zz4=" },
      { name: 5 },
    ])
      expect([style, await code({ style })]).toEqual([style, "invalid_document"]);
  });

  it("refuses a template that isn't there", async () => {
    for (const template of ["invoice9", "", "constructor", "__proto__", undefined])
      expect(await code({ template })).toBe(typeof template === "string" ? "unknown_template" : "invalid_document");
  });

  it("names letters it can't show, wherever they are", async () => {
    await expect(draw({ style: { footer: "שלום" } })).rejects.toMatchObject({
      code: "unsupported_characters",
      characters: "שלום",
    });
    await expect(
      draw({ data: { ...DATA, total: "1", lines: [{ description: "ab ไ", quantity: "1", amount: "1" }] } })
    ).rejects.toMatchObject({ characters: "ไ" });
  });
});
