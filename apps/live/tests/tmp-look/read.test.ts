import { readFileSync } from "node:fs";
import { PDFParse } from "pdf-parse";
import { it } from "vitest";
it("reads", async () => {
  const { text } = await new PDFParse(new Uint8Array(readFileSync(`${process.env.OUT}/look-fr.pdf`))).getText();
  const at = text.indexOf("Rien");
  (await import("node:fs")).writeFileSync(`${process.env.OUT}/read.txt`, [JSON.stringify(text.slice(at, at + 12)), [...text.slice(at, at + 12)].map((c) => c.codePointAt(0)!.toString(16)).join(" ")].join(" "));
});
