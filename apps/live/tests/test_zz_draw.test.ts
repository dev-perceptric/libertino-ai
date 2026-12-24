import { readFileSync, writeFileSync } from "node:fs";
import { it } from "vitest";
import { renderDocument } from "@/lib/documents/render";
it("draws", async () => {
  const copies = JSON.parse(readFileSync("/tmp/claude-0/s/539268541680/scratchpad/swarm/work-reports-money/content.json", "utf8"));
  const style = { name: "Northside", logo: "", accent_color: "#0f766e", font: "inter", page_size: "A4", footer: "Northside" };
  for (const [index, data] of copies.entries())
    writeFileSync("/tmp/claude-0/s/539268541680/scratchpad/swarm/work-reports-money/report" + index + ".pdf", await renderDocument({ template: "client_report", language: index ? "de" : "en", style, data }));
});
