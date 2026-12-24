/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

/* oxlint-disable no-await-in-loop -- one drawing after the other, as in the app */
import { PDFParse } from "pdf-parse";
import { describe, expect, it } from "vitest";
import { formatFor, LANGUAGES } from "@/lib/documents/format";
import type { TDocumentLanguage } from "@/lib/documents/format";
import { addressLines, formatHours, formatPercent, formatQuantity } from "@/lib/documents/invoice-format";
import { renderDocument } from "@/lib/documents/render";
import { INVOICE_TEXTS } from "@/lib/documents/texts/invoice";

const STYLE = {
  name: "Northside Studio",
  logo: "",
  accent_color: "#0f766e",
  font: "inter",
  page_size: "A4",
  footer: "Northside Studio, Main Street 1",
};

const LINE = {
  text: "Homepage design",
  minutes: 2280,
  quantity: "38",
  unit: "hour",
  price: "100.00",
  discount: "0.00",
  tax_percent: "21",
  amount: "3800.00",
};

const INVOICE = {
  kind: "invoice",
  number: "INV-2026-0042",
  date: "2026-12-22",
  due_date: "2027-01-21",
  language: "en",
  currency: "USD",
  seller: {
    name: "Northside Studio B.V.",
    address: {
      line1: "Main Street 1",
      line2: "",
      postal_code: "1011 AB",
      city: "Amsterdam",
      region: "",
      country: "NL",
    },
    tax_number: "NL001234567B01",
    company_number: "12345678",
    bank: { holder: "Northside Studio", iban: "NL91ABNA0417164300", bic: "ABNANL2A" },
  },
  buyer: {
    name: "Riverside Bakery",
    address: {
      line1: "River Road 5",
      line2: "",
      postal_code: "94107",
      city: "San Francisco",
      region: "CA",
      country: "US",
    },
    tax_number: "",
    company_number: "",
  },
  reference: "Spring campaign",
  po_number: "PO-5566",
  note: "Thanks for the good work together.",
  period: { from: "2026-12-01", to: "2026-12-09" },
  corrects: null,
  lines: [LINE],
  subtotal: "3800.00",
  taxes: [{ name: "VAT", percent: "21", note: "", subtotal: "3800.00", amount: "798.00" }],
  total: "4598.00",
  files: [{ id: "a", name: "Terms.pdf", size: 1000 }],
  hours: null,
};

const draw = (data: Record<string, unknown> = {}, language = "en") =>
  renderDocument({ template: "invoice", language, style: STYLE, data: { ...INVOICE, ...data } });

const read = async (pdf: Buffer) => {
  const { pages } = await new PDFParse(new Uint8Array(pdf)).getText();
  return pages.map(({ text }) => text);
};

const plain = (text: string) => text.normalize("NFKC").replace(/\s+/g, "");

describe("the invoice", () => {
  it.each(Object.keys(LANGUAGES) as TDocumentLanguage[])("shows every amount and date in %s", async (language) => {
    const data = {
      lines: [
        LINE,
        { ...LINE, text: "Shop", quantity: "2", unit: "piece", price: "50.00", discount: "10.00", amount: "90.00" },
      ],
    };
    const all = plain((await read(await draw(data, language))).join(""));
    const { money, date } = formatFor(language);
    for (const amount of ["3800", "4598", "798", "100", "50", "90"]) expect(all).toContain(plain(money(amount, "USD")));
    for (const day of ["2026-12-22", "2027-01-21", "2026-12-01", "2026-12-09"]) expect(all).toContain(plain(date(day)));
    const text = INVOICE_TEXTS[language];
    for (const label of [text.invoice, text.due, text.pay_to, text.subtotal, text.total, text.discount, text.po_number])
      expect(all).toContain(plain(label));
    expect(all).toContain("INV-2026-0042");
    expect(all).toContain("NL91ABNA0417164300");
    expect(all).toContain("Terms.pdf");
    expect(all).not.toContain(plain(text.draft));
  });

  it("has every text in every language", () => {
    const keys = Object.keys(INVOICE_TEXTS.en);
    for (const [language, texts] of Object.entries(INVOICE_TEXTS)) {
      expect(Object.keys(texts), language).toEqual(keys);
      expect(texts.for_invoice, language).toMatch(/\{number\}/);
      expect(texts.for_invoice, language).toMatch(/\{date\}/);
      expect(texts.tax_on, language).toMatch(/\{name\}.*\{amount\}/);
      expect(texts.mention, language).toContain("{number}");
    }
  });

  it("draws a part of a fixed price, which has no quantity, unit or price", async () => {
    const part = { ...LINE, text: "First half", minutes: 0, quantity: null, unit: "", price: null, amount: "600.00" };
    const [page] = await read(await draw({ lines: [part] }));
    expect(page).toMatch(/First half\s+21%\s+\$600\.00/);
  });

  it("repeats the head of a long table, and has every one of 80 lines once", async () => {
    const lines = Array.from({ length: 80 }, (_, index) => ({
      ...LINE,
      text: `Round ${index + 1} of the design, with notes on what changed since the last version`,
      amount: `${1000 + index}.50`,
    }));
    const pages = await read(await draw({ lines }));
    expect(pages.length).toBeGreaterThan(2);
    for (const page of pages.slice(0, -1)) expect(page).toContain("Quantity");
    pages.forEach((page, index) => expect(page).toContain(`Page ${index + 1} of ${pages.length}`));
    for (const { amount } of lines) expect(pages.join("").split(formatFor("en").money(amount, "USD"))).toHaveLength(2);
  });

  it("writes yen without cents", async () => {
    const [page] = await read(
      await draw(
        {
          currency: "JPY",
          lines: [{ ...LINE, text: "ウェブサイトのデザイン", price: "12000", amount: "456000" }],
          subtotal: "456000",
          taxes: [{ name: "消費税", percent: "10", note: "", subtotal: "456000", amount: "45600" }],
          total: "501600",
        },
        "ja"
      )
    );
    const text = plain(page);
    for (const part of ["ウェブサイトのデザイン", "¥456,000", "¥45,600", "¥501,600", "消費税10%"])
      expect(text).toContain(part);
    expect(text).not.toContain(".00");
  });

  it("draws Georgian", async () => {
    const [page] = await read(
      await draw({ note: "გმადლობთ თანამშრომლობისთვის", lines: [{ ...LINE, text: "ვებსაიტის დიზაინი" }] }, "ka-ge")
    );
    expect(page).toContain("ვებსაიტის დიზაინი");
    expect(page).toContain("გმადლობთ თანამშრომლობისთვის");
  });

  it("says which invoice a credit note is for, and asks for no payment", async () => {
    const [page] = await read(
      await draw({
        kind: "credit_note",
        number: "CN-2026-0003",
        due_date: null,
        corrects: { number: "INV-2026-0042", date: "2026-12-22" },
      })
    );
    expect(page).toContain("Credit note CN-2026-0003");
    expect(page).toContain("For invoice INV-2026-0042 of December 22, 2026");
    expect(page).toContain("Total credit");
    for (const missing of ["Pay to", "NL91", "Pay by", "Total to pay"]) expect(page).not.toContain(missing);
  });

  it("takes the client's credit off below the total", async () => {
    const [page] = await read(await draw({ total: "800.00", credit_used: "200.00", to_pay: "600.00" }));
    const text = plain(page);
    for (const part of ["Your credit-$200.00", "Total to pay$600.00", "Total$800.00"])
      expect(text).toContain(plain(part));
  });

  it("says why there's no tax, and shows no empty columns", async () => {
    const [page] = await read(
      await draw({
        lines: [{ ...LINE, tax_percent: "0" }],
        taxes: [
          {
            name: "Reverse charge",
            percent: "0",
            note: "VAT reverse charge applies.",
            subtotal: "3800.00",
            amount: "0.00",
          },
        ],
      })
    );
    expect(page).toContain("VAT reverse charge applies.");
    expect(page).not.toContain("Discount");
    const [untaxed] = await read(await draw({ lines: [{ ...LINE, tax_percent: null }], taxes: [] }));
    expect(untaxed).not.toMatch(/\bTax\b(?! number)/);
  });

  it("marks a draft on every page", async () => {
    const lines = Array.from({ length: 60 }, () => LINE);
    const pages = await read(await draw({ number: "", date: null, due_date: null, is_draft: true, lines }));
    expect(pages.length).toBeGreaterThan(1);
    for (const page of pages) expect(page).toContain("Draft");
  });

  it("lists 2,000 rows of hours in less than 2 MB, with names only where they're shown", async () => {
    const hours = Array.from({ length: 2000 }, (_, index) => ({
      date: "2026-12-01",
      text: `Work item ${index + 1}`,
      minutes: 45,
    }));
    expect(JSON.stringify({ ...INVOICE, hours }).length).toBeLessThan(2_000_000);
    const start = process.cpuUsage();
    const pdf = await draw({ hours });
    // The queue stops a drawing after 20 seconds. This counts only its own work, so a busy machine doesn't matter
    const { user, system } = process.cpuUsage(start);
    expect((user + system) / 1000).toBeLessThan(15_000);
    expect(pdf.length).toBeLessThan(2_000_000);
    const pages = await read(pdf);
    expect(pages.join("\n")).toContain("Work item 2000");
    expect(pages.join("\n")).not.toContain("Person");
    const withNames = await read(
      await draw({
        lines: Array.from({ length: 30 }, () => LINE),
        hours: [{ ...hours[0], person: "Marco", note: "With the client" }],
      })
    );
    for (const part of ["Person", "Marco", "With the client"]) expect(withNames.join("")).toContain(part);
  }, 60_000);

  it("refuses fields it doesn't know", async () => {
    for (const data of [
      { cost: "12.00" },
      { lines: [{ ...LINE, cost: "12.00" }] },
      { hours: [{ date: "2026-12-01", text: "Work", minutes: 5, user_id: "x" }] },
      { buyer: { ...INVOICE.buyer, private_note: "Pays late" } },
    ])
      await expect(draw(data)).rejects.toThrow();
  });
});

describe("the words around an invoice", () => {
  it("writes an address as on an envelope", () => {
    expect(addressLines(INVOICE.seller.address, "en")).toEqual(["Main Street 1", "1011 AB Amsterdam", "Netherlands"]);
    expect(addressLines(INVOICE.buyer.address, "en")).toEqual([
      "River Road 5",
      "San Francisco, CA 94107",
      "United States",
    ]);
    expect(addressLines({ line1: "", city: "Tbilisi", country: "ZZZ" }, "en")).toEqual(["Tbilisi", "ZZZ"]);
  });

  it("writes percentages and quantities in the language", () => {
    expect(formatPercent("7.5", "en")).toBe("7.5%");
    expect(formatPercent("21", "de")).toBe("21\u00A0%");
    expect(formatQuantity("38", "hour", "en")).toBe("38 hr");
    expect(formatQuantity("1.25", "piece", "de")).toBe("1,25");
    expect(formatQuantity("2", "day", "en")).toBe("2 days");
  });

  it.each([
    [2280, "38 hr"],
    [665, "11 hr 5 min"],
    [45, "45 min"],
  ])("writes %i minutes as hours and minutes", (minutes, text) => {
    expect(formatHours(minutes, "en")).toBe(text);
  });
});
