import { writeFileSync } from "node:fs";
import { it } from "vitest";
import { renderDocument } from "@/lib/documents/render";
it("probe", async () => {
  const jp = "東京都千代田区丸の内一丁目九番一号グラントウキョウノースタワー二十階株式会社ノースサイドスタジオ登録番号".repeat(8);
  for (const len of [200, 300]) for (const extra of [0, 1, 2, 3, 4, 5]) {
    const b = await renderDocument({ template: "sample", language: "ja",
      style: { name: "N", logo: "", accent_color: "#0f766e", font: "inter", page_size: extra % 2 ? "LETTER" : "A4", footer: jp.slice(0, len) },
      data: { date: "2026-12-23", currency: "JPY", total: "1", lines: Array.from({ length: 40 }, (_, i) => ({ description: (i < extra ? "設計の作業 ".repeat(9) : "ROWTEXT") + i, quantity: "1", amount: "10" })) } });
    writeFileSync(`/tmp/claude-0/s/539268541680/scratchpad/revdocs-ov-${len}-${extra}.pdf`, b);
  }
}, 100000);
