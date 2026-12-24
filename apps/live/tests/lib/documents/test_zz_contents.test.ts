import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { expect, it } from "vitest";
import { renderDocument } from "@/lib/documents/render";
const dir = "/tmp/claude-0/s/539268541680/scratchpad/swarm/scratch/sales-b/contents/";
const STYLE = { name: "Northside Studio", logo: "", accent_color: "#006399", font: "inter", page_size: "A4", footer: "" };
const files = readdirSync(dir).filter((name) => name.endsWith(".json"));
it("has files", () => expect(files.length).toBe(36));
it.each(files)("draws %s", async (name) => {
  const data = JSON.parse(readFileSync(dir + name, "utf8"));
  const pdf = await renderDocument({ template: "proposal", language: "en", style: STYLE, data });
  writeFileSync(dir + name.replace("json", "pdf"), pdf);
});
