import { Session } from "node:inspector/promises";
import { writeFileSync } from "node:fs";
import { it } from "vitest";
import { renderDocument } from "@/lib/documents/render";
it("seconds", async () => {
  const lines: string[] = [];
  for (const count of [6, 15]) {
    const columns = Array.from({ length: count }, (_, i) => ({ label: `Abrechenbare Stunden ${i}`, kind: i < 3 ? "text" : "minutes" }));
    const rows = Array.from({ length: 1000 }, (_, r) => columns.map((_c, i) => (i < 3 ? `Zeile ${r} mit Text` : (r * i) % 977)));
    const [cpu, wall] = [process.cpuUsage(), Date.now()];
    await renderDocument({ template: "report", language: "de", style: { name: "N", logo: "", accent_color: "#0f766e", font: "inter", page_size: "A4", footer: "" },
      data: { name: "X", first: null, last: null, today: "2026-12-31", filters: [], chart: null, columns, rows, totals: [], scope: null } });
    const used = process.cpuUsage(cpu);
    lines.push(`${count} columns: ${(Date.now() - wall) / 1000} s, cpu ${(used.user + used.system) / 1e6} s`);
  }
  writeFileSync(process.env.PROF_OUT!, lines.join("\n"));
}, 100000);
