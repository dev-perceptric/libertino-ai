/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import { DocumentError } from "@/lib/documents/errors";
import { prepare } from "@/lib/documents/characters";
import { fontStack, loadFonts } from "@/lib/documents/fonts";
import { formatFor } from "@/lib/documents/format";
import { breakWord } from "@/lib/documents/line-breaks";

const LOCALES = path.resolve(__dirname, "../../../../../packages/i18n/src/locales");
const EMOJI = /\p{Extended_Pictographic}|\p{Emoji_Modifier}|\p{Join_Control}|\p{Variation_Selector}/u;

let letters: ReadonlySet<number>;
beforeAll(async () => {
  letters = await loadFonts();
});

const unsupported = (value: unknown) => {
  try {
    prepare(value, letters);
  } catch (error) {
    if (error instanceof DocumentError && error.code === "unsupported_characters") return error.characters;
    throw error;
  }
  return undefined;
};

describe("letters", () => {
  it("covers every text in our 22 languages", () => {
    const locales = readdirSync(LOCALES).filter((name) => !name.startsWith("."));
    expect(locales).toHaveLength(22);
    for (const locale of locales) {
      const missing = new Set<string>();
      for (const file of readdirSync(path.join(LOCALES, locale)))
        for (const letter of readFileSync(path.join(LOCALES, locale, file), "utf8"))
          if (letter > " " && !letters.has(letter.codePointAt(0)!) && !EMOJI.test(letter)) missing.add(letter);
      expect([locale, ...missing]).toEqual([locale]);
    }
  });

  it("covers names, currencies and signs that small fonts lack", () => {
    const text = "髙﨑濵𠮷 ₾₴₺₫₩₽¥€£ Łğạơѣґ （）！：， →✓≤≥ №";
    expect(prepare(text, letters)).toBe(text);
  });

  it("leaves out emoji but keeps © ® ™ and digits", () => {
    const text = "Party 🎉 for 👩‍👩‍👧 done ✓ 🇬🇪 © ® ™ 2️⃣ 👍🏽";
    expect(prepare(text, letters).trim()).toBe("Party for done ✓ © ® ™ 2");
  });

  it("puts letters typed in two pieces together", () => {
    expect(prepare("Cafe\u0301 Vie\u0323\u0302t", letters)).toBe("Café Việt");
  });

  it("replaces signs that look the same", () => {
    expect(prepare("1\u202F234\u1680€ a\u2011b \uFB01ne\u200B\uFEFF\u00AD\u0007", letters)).toBe(
      "1\u00A0234 € a-b fine"
    );
    expect(prepare("one\r\ntwo\tthree", letters)).toBe("one\ntwo three");
  });

  it("starts a new line where another program did", () => {
    for (const separator of ["\u2028", "\u2029", "\u000B", "\u000C", "\u0085", "\r"])
      expect(prepare(`one${separator}two`, letters)).toBe("one\ntwo");
  });

  it("names letters it can't show", () => {
    expect(unsupported("שלום")).toBe("שלום");
    expect(unsupported({ lines: [{ text: "Hi" }, { text: "مم" }], name: "ไ" })).toBe("مไ");
    expect(unsupported("\u05E9".repeat(500))).toBe("ש");
  });

  it("leaves everything that isn't text alone", () => {
    const value = { amount: 5, list: [true, null, undefined, "a\u202Fb"] };
    expect(prepare(value, letters)).toEqual({ amount: 5, list: [true, null, undefined, "a\u00A0b"] });
    expect(value.list[3]).toBe("a\u202Fb");
  });
});

describe("fonts", () => {
  it("has every script in both looks, and starts with the one of the language", () => {
    for (const font of ["inter", "source_serif"] as const) {
      const stack = fontStack(font, "en");
      expect(new Set(fontStack(font, "zh-CN"))).toEqual(new Set(stack));
      expect(stack.length).toBeGreaterThanOrEqual(6);
    }
    expect(fontStack("source_serif", "en")[0]).not.toBe(fontStack("inter", "en")[0]);
    const first = (language: string) => fontStack("inter", language).find((name) => / (JP|SC|TC|KR)$/.test(name));
    expect(["en", "ja", "zh-CN", "zh-TW", "ko"].map(first)).toEqual([
      "Document JP",
      "Document JP",
      "Document SC",
      "Document TC",
      "Document KR",
    ]);
  });
});

describe("amounts and dates", () => {
  it("keeps amounts whole", () => {
    expect(formatFor("fr").money("1234567.5", "EUR")).toBe("1\u00A0234\u00A0567,50\u00A0€");
    expect(formatFor("ja").money("1000", "JPY")).toBe("¥1,000");
    expect(formatFor("ka-ge").money("1234.5", "GEL")).toBe("1234,50\u00A0₾");
    expect(formatFor("de").money("-1234.5", "EUR")).toBe("-1.234,50\u00A0€");
    expect(formatFor("en").money("0", "USD")).toBe("$0.00");
  });

  it("never loses a cent", () => {
    expect(formatFor("en").money("12345678901234.56", "USD")).toBe("$12,345,678,901,234.56");
    expect(formatFor("en").number("12345678901234.56")).toBe("12,345,678,901,234.56");
    expect(formatFor("en").money("0.125", "USD")).toBe("$0.125");
    // Written without cents by default, though they have them
    for (const currency of ["HUF", "IDR", "PKR", "COP", "ALL"]) {
      expect(formatFor("en").money("100.50", currency)).toBe(`${currency}\u00A0100.50`);
      expect(formatFor("en").money("100.5", currency)).toBe(`${currency}\u00A0100.50`);
      expect(formatFor("en").money("-301.5", currency)).toBe(`-${currency}\u00A0301.50`);
    }
    expect(formatFor("de").money("1234.5", "HUF")).toBe("1.234,50\u00A0HUF");
  });

  it("shows no cents that aren't there", () => {
    expect(formatFor("en").money("100.00", "HUF")).toBe("HUF\u00A0100");
    expect(formatFor("ja").money("1000.00", "JPY")).toBe("¥1,000");
    expect(formatFor("en").money("5.5000", "USD")).toBe("$5.50");
  });

  it("shows a quantity without useless zeros", () => {
    expect(formatFor("de").number("12.50")).toBe("12,5");
    expect(formatFor("en").number("3")).toBe("3");
  });

  it("writes the same day everywhere", () => {
    expect(formatFor("en").date("2026-12-23")).toBe("December 23, 2026");
    expect(formatFor("de").date("2026-12-23")).toBe("23. Dezember 2026");
    expect(formatFor("ua").date("2026-01-01")).toMatch(/^1 січня 2026\sр\.$/);
  });

  it("uses English for a language it doesn't know", () => {
    for (const language of ["xx", "", "constructor", "../../etc", "de-AT-x"])
      expect(formatFor(language).date("2026-12-23")).toBe("December 23, 2026");
  });
});

describe("line breaks", () => {
  // A line may end before every piece. The empty text before each one keeps the hyphen away.
  const pieces = (word: string) => breakWord(word).filter(Boolean);

  it("never draws a hyphen", () => {
    for (const word of ["Haus", "日本語", "a日b", "x".repeat(60)]) {
      const parts = breakWord(word);
      expect(parts.filter((_, index) => index % 2 === 0).every((part) => part === "")).toBe(true);
      expect(parts.join("")).toBe(word);
    }
  });

  it("keeps words and amounts whole", () => {
    for (const word of ["Gestaltungsrichtlinien", "1\u00A0234\u00A0567,50\u00A0€", "Łódź", "👍", "\n"])
      expect(pieces(word)).toEqual([word]);
  });

  it("cuts a word that fits no line", () => {
    const cut = pieces("Donaudampfschifffahrtselektrizitätenhauptbetriebswerkbau");
    expect(cut.length).toBeGreaterThan(3);
    expect(cut.every((piece) => piece.length <= 14)).toBe(true);
    expect(pieces(`${"a".repeat(29)}𠮷`).join("")).toBe(`${"a".repeat(29)}𠮷`);
  });

  it("breaks Chinese, Japanese and Korean anywhere but next to a mark", () => {
    expect(pieces("首页设计")).toEqual(["首", "页", "设", "计"]);
    expect(pieces("第一轮，（含修改）。好")).toEqual(["第", "一", "轮，", "（含", "修", "改）。", "好"]);
    expect(pieces("「チーム」は")).toEqual(["「チー", "ム」", "は"]);
    expect(pieces("第10回Website")).toEqual(["第", "10", "回", "Website"]);
    expect(pieces("𠮷野")).toEqual(["𠮷", "野"]);
  });

  it("leaves spaces as they are", () => {
    expect(breakWord(" ")).toEqual([" "]);
    expect(breakWord("   ")).toEqual([" ", " ", " "]);
  });
});
