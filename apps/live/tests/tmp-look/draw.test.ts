import { writeFileSync } from "node:fs";
import { it } from "vitest";
import { renderDocument } from "@/lib/documents/render";
const OUT = process.env.OUT!;
const style = { name: "Northside Studio", logo: "", accent_color: "#0f766e", font: "inter", page_size: "A4", footer: "Northside Studio, Main Street 1" };
it("draws", async () => {
  for (const language of (process.env.LANGS ?? "fr").split(","))
    writeFileSync(`${OUT}/look-${language}.pdf`, await renderDocument({ template: "sample", language, style: { ...style, ...JSON.parse(process.env.STYLE ?? "{}") }, data: { date: "2026-12-23", currency: process.env.CUR ?? "EUR" } }));
}, 60000);
