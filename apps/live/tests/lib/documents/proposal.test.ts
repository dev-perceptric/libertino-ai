/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { PDFParse } from "pdf-parse";
import { describe, expect, it } from "vitest";
import { formatFor, LANGUAGES } from "@/lib/documents/format";
import type { TDocumentLanguage } from "@/lib/documents/format";
import { renderDocument } from "@/lib/documents/render";
import { PROPOSAL_TEXTS } from "@/lib/documents/texts/proposal";

const STYLE = {
  name: "Northside Studio",
  logo: "",
  accent_color: "#006399",
  font: "inter",
  page_size: "A4",
  footer: "Northside Studio, Main Street 1",
};

const HOURS = { name: "Design", basis: "hours", detail: null, total: "4000.00" };
const FIXED = { name: "Homepage", basis: "fixed", detail: null, total: "6000.00" };

const PRICE = {
  shows: "lines",
  currency: "USD",
  per: null,
  months: null,
  open_hours: [],
  sections: [{ name: "", total: "10000.00", lines: [HOURS, FIXED] }],
  subtotal: "10000.00",
  tax: { name: "VAT 21%", percent: "21", note: "", amount: "2100.00" },
  total: "12100.00",
  in_all: null,
};

const RETAINER = {
  ...PRICE,
  per: "month",
  months: 12,
  sections: [{ name: "", total: "1234.50", lines: [{ name: "Care", basis: "fixed", detail: null, total: "1234.50" }] }],
  open_hours: [{ name: "Care", unit: "hour", price: "98.76", is_extra: true }],
  subtotal: "1234.50",
  tax: { ...PRICE.tax, amount: "259.25" },
  total: "1493.75",
  in_all: { subtotal: "14814.00", tax: "3111.00", total: "17925.00" },
};

const intro = {
  id: "intro",
  title: "",
  html: '<p>Hi Cleo</p><ul><li><p>Fast</p></li><li><p>Clear</p></li></ul><table><tbody><tr><td><p>Phase</p></td><td><p>Weeks</p></td></tr></tbody></table><p>See <a href="https://riverside.test/">your site</a></p>',
};
const included = {
  id: "included",
  title: "",
  html: "",
  sections: [{ name: "Website", text: "Everything people see", lines: [{ name: "Homepage", text: "Two rounds" }] }],
};
const priced = (price: Record<string, unknown> = {}) => ({
  id: "price",
  title: "",
  html: "",
  price: { ...PRICE, ...price },
});
const dates = { id: "dates", title: "", html: "", starts_on: "2027-02-01", ends_on: "2027-04-30", months: null };
const terms = { id: "terms", title: "The small print", html: "<p>Pay within 30 days.</p>" };

const PROPOSAL = {
  number: "PRO-0012",
  version: 2,
  title: "New website",
  language: "en",
  valid_until: "2027-01-21",
  client_name: "Riverside Coffee",
  sent_by: "Tess Hill",
  parts: [intro, included, priced(), dates, terms],
  has_terms: true,
};

const ACCEPTANCE = {
  name: "Cleo Park",
  email: "cleo@riverside.test",
  at: "2026-12-28T10:04:00+01:00",
  ip_address: "203.0.113.7",
  browser: "Firefox 140 on macOS",
  fingerprint: "9f2c".repeat(16),
  recorded_by: "",
};

const draw = (data: Record<string, unknown> = {}, language = "en") =>
  renderDocument({ template: "proposal", language, style: STYLE, data: { ...PROPOSAL, language, ...data } });

const read = async (pdf: Buffer) => {
  const { pages } = await new PDFParse(new Uint8Array(pdf)).getText();
  return pages.map(({ text }) => text);
};

const readAll = async (data?: Record<string, unknown>, language?: string) =>
  (await read(await draw(data, language))).join("\n");

const plain = (text: string) => text.normalize("NFKC").replace(/\s+/g, "");

/** What gets filled in, such as `{date}`. */
const names = (text: string) => (text.match(/\{\w+\}/g) ?? []).toSorted();

describe("the proposal", () => {
  it.each(Object.keys(LANGUAGES) as TDocumentLanguage[])("shows every amount and date in %s", async (language) => {
    const text = PROPOSAL_TEXTS[language];
    const all = plain(await readAll({ parts: [intro, included, priced(), dates] }, language));
    const { money, date } = formatFor(language);
    for (const amount of ["4000", "6000", "10000", "2100", "12100"]) expect(all).toContain(plain(money(amount, "USD")));
    for (const day of ["2027-01-21", "2027-02-01", "2027-04-30"]) expect(all).toContain(plain(date(day)));
    for (const label of [text.intro, text.included, text.price, text.dates, text.basis_hours, text.total])
      expect(all).toContain(plain(label));
  });

  it("has every text in every language", () => {
    for (const [language, texts] of Object.entries(PROPOSAL_TEXTS)) {
      expect(Object.keys(texts), language).toEqual(Object.keys(PROPOSAL_TEXTS.en));
      for (const [key, text] of Object.entries(PROPOSAL_TEXTS.en))
        expect(names(texts[key as keyof typeof texts]), `${language} ${key}`).toEqual(names(text));
    }
  });

  it("says who it's for, who made it and how long it's open", async () => {
    const [page] = await read(await draw());
    for (const text of ["New website", "For Riverside Coffee", "By Tess Hill", "Valid until January 21, 2027"])
      expect(page).toContain(text);
    expect(page).toContain("PRO-0012, version 2");
    expect(page).toContain("Northside Studio, Main Street 1");
  });

  it("keeps the parts in their order, with their own titles", async () => {
    const all = await readAll({ parts: [terms, priced(), intro] });
    const places = ["The small print", "Price", "Introduction"].map((title) => all.indexOf(title));
    expect(places.every((place) => place >= 0)).toBe(true);
    expect(places).toEqual(places.toSorted((one, two) => one - two));
    for (const missing of ["What’s included", "Dates"]) expect(all).not.toContain(missing);
  });

  it("keeps a table, a list and a link in the text", async () => {
    const all = await readAll();
    for (const text of ["Hi Cleo", "Fast", "Clear", "Phase", "Weeks", "your site", "Pay within 30 days."])
      expect(all).toContain(text);
    expect(all).toContain("Everything people see");
    expect(all).toContain("Two rounds");
  });

  it("shows hours only when they're in the data", async () => {
    const detail = { quantity: "40", unit: "hour", price: "100.00", discount: "10" };
    const without = await readAll({ parts: [priced()] });
    expect(without).toContain("Estimate, billed by the hours worked");
    expect(without).not.toMatch(/\b40\b/);
    const [page] = await read(
      await draw({
        parts: [priced({ sections: [{ name: "", total: "3600.00", lines: [{ ...HOURS, detail }] }] })],
      })
    );
    expect(page).toContain("40 hr × $100.00, less 10%");
  });

  it("says how firm each line is", async () => {
    const lines = [
      { ...FIXED, detail: { quantity: "3", unit: "piece", price: "2000.00", discount: "0" } },
      { name: "Build", basis: "up_to", detail: null, total: "5000.00" },
      { name: "Fonts", basis: "estimate", detail: null, total: "250.00" },
      { name: "Meetings", basis: "included", detail: null, total: null },
      {
        name: "Copywriting",
        basis: "hours",
        detail: { quantity: null, unit: "hour", price: "100.00", discount: "0" },
        total: null,
      },
    ];
    const open_hours = [{ name: "Copywriting", unit: "hour", price: "100.00", is_extra: false }];
    const all = await readAll({ parts: [priced({ sections: [{ name: "", total: "1.00", lines }], open_hours })] });
    expect(all).toContain("3 × $2,000.00");
    expect(all).toMatch(/Build\s+At most/);
    expect(all).toMatch(/Fonts\s+Estimate/);
    expect(all).toMatch(/Meetings\s+Included/);
    expect(all).toMatch(/Copywriting\s+\$100\.00 an hour/);
    expect(all).toContain("Plus hours at $100.00 an hour (Copywriting)");
    // It isn't an estimate when nobody says how many hours
    expect(all).not.toContain("billed by the hours worked");
  });

  it("shows only sections, or one total", async () => {
    const sections = [
      { name: "", total: "83.33" },
      { name: "Website", total: "166.66" },
    ];
    const some = await readAll({ parts: [priced({ shows: "sections", sections })] });
    expect(some).toMatch(/Website\s+\$166\.66/);
    expect(some).toMatch(/Other\s+\$83\.33/);
    const { sections: _, ...price } = PRICE;
    const total = await readAll({ parts: [{ ...priced(), price: { ...price, shows: "total" } }] });
    expect(total).toContain("$12,100.00");
    for (const missing of ["Website", "Other", "Amount"]) expect(total).not.toContain(missing);
  });

  it("writes a retainer by the month, and what it comes to in all", async () => {
    const months = { id: "dates", title: "", html: "", starts_on: null, ends_on: null, months: 12 };
    const all = await readAll({ parts: [priced(RETAINER), months] });
    for (const amount of ["$1,234.50", "$259.25", "$1,493.75", "$14,814.00", "$3,111.00", "$17,925.00"])
      expect(all).toContain(amount);
    expect(all).toContain("Total, per month");
    expect(all).toContain("Total, 12 months");
    expect(all).toContain("Extra hours at $98.76 an hour (Care)");
    expect(all).toContain("Runs for 12 months");
  });

  it("says when prices are without tax, and why there's none", async () => {
    const untaxed = await readAll({ parts: [priced({ tax: null, total: "10000.00" })] });
    expect(untaxed).toContain("Prices are without tax.");
    expect(untaxed).not.toContain("Subtotal");
    const tax = { name: "No tax", percent: "0", note: "VAT reverse charged", amount: "0.00" };
    const reversed = await readAll({ parts: [priced({ tax, total: "10000.00" })] });
    expect(reversed).toContain("VAT reverse charged");
    expect(reversed).not.toContain("Prices are without tax.");
  });

  it("says what's paid when, for each line", async () => {
    const on = "2027-02-01";
    const plan = [
      { line: "Homepage", text: "At the start", amount: "3000.00", on, milestone: null },
      { line: "Homepage", text: "Design", amount: "1500.00", on: null, milestone: "Design done" },
      { line: "Homepage", text: "Launch", amount: "1500.00", on: null, milestone: null },
    ];
    const all = await readAll({ parts: [priced({ plan })] });
    expect(all).toMatch(/What you pay when\s+Homepage/);
    expect(all).toMatch(/At the start\s+On February 1, 2027\s+\$3,000\.00/);
    expect(all).toMatch(/Design\s+When Design done is done\s+\$1,500\.00/);
    expect(all).toMatch(/Launch\s+\$1,500\.00/);
    expect(all).toContain("These amounts are without tax.");
    // With one total nobody reads which lines there are, and without tax the prices say so already
    const { sections: _, ...price } = PRICE;
    const plain_plan = plan.map(({ line: __, ...part }) => part);
    const total = await readAll({
      parts: [{ ...priced(), price: { ...price, shows: "total", tax: null, plan: plain_plan } }],
    });
    expect(total).toContain("What you pay when");
    for (const missing of ["Homepage", "These amounts are without tax."]) expect(total).not.toContain(missing);
    expect(await readAll({ parts: [priced()] })).not.toContain("What you pay when");
  });

  it("has no total when there are only hours as they come", async () => {
    const open_hours = [{ unit: "hour", price: "100.00", is_extra: false }];
    const all = await readAll({ parts: [priced({ subtotal: null, tax: null, total: null, open_hours })] });
    expect(all).toContain("Plus hours at $100.00 an hour");
    expect(all).not.toContain("Total");
  });

  it("adds a page that says who accepted it", async () => {
    const pages = await read(await draw({ acceptance: ACCEPTANCE }));
    const before = await read(await draw());
    expect(pages).toHaveLength(before.length + 1);
    const last = pages.at(-1) ?? "";
    for (const text of ["Accepted", "Cleo Park", "cleo@riverside.test", "203.0.113.7", "Firefox 140 on macOS"])
      expect(last).toContain(text);
    expect(last).toMatch(/December 28, 2026.*10:04 AM GMT\+1/);
    expect(plain(last)).toContain(ACCEPTANCE.fingerprint);
    expect(before.join("")).not.toContain("Accepted");
  });

  it("says who recorded a yes, instead of an address", async () => {
    const recorded = { ...ACCEPTANCE, ip_address: "", browser: "", recorded_by: "Tess Hill" };
    const last = (await read(await draw({ acceptance: recorded }))).at(-1) ?? "";
    expect(last).toContain("Recorded by Tess Hill");
    for (const missing of ["IP address", "Browser"]) expect(last).not.toContain(missing);
  });

  it("writes German labels", async () => {
    const all = await readAll({ acceptance: ACCEPTANCE }, "de");
    for (const text of ["Für Riverside Coffee", "Was enthalten ist", "Zwischensumme", "Angenommen", "Fingerabdruck"])
      expect(all).toContain(text);
    expect(all).toMatch(/12\.100,00\s\$/);
  });

  it("breaks 60 lines over pages and keeps the total together", async () => {
    const lines = Array.from({ length: 60 }, (_, index) => ({
      ...HOURS,
      name: `Round ${index + 1} of the design`,
      total: `${1000 + index}.50`,
    }));
    const pages = await read(
      await draw({ parts: [priced({ sections: [{ name: "Website", total: "1.00", lines }] })] })
    );
    expect(pages.length).toBeGreaterThan(1);
    for (const { total } of lines) expect(pages.join("").split(formatFor("en").money(total, "USD"))).toHaveLength(2);
    const totals = pages.find((page) => page.includes("Subtotal")) ?? "";
    for (const amount of ["$10,000.00", "$2,100.00", "$12,100.00"]) expect(totals).toContain(amount);
  });

  it.each([
    ["the proposal", { chance: 60 }],
    ["a line", { parts: [priced({ sections: [{ name: "", total: "1.00", lines: [{ ...HOURS, cost: "50.00" }] }] })] }],
    ["a part", { parts: [{ ...intro, note: "Margin is 40%" }] }],
    ["the answer", { acceptance: { ...ACCEPTANCE, note: "Called us" } }],
  ])("isn't drawn with a field on %s that nobody planned for", async (_, data) => {
    await expect(draw(data)).rejects.toThrow();
  });
});
