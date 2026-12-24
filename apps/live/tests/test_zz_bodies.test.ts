import { readFileSync, writeFileSync } from "node:fs";
import { it } from "vitest";
import { renderDocument } from "@/lib/documents/render";
it("draws what the API sends", async () => {
  const bodies = JSON.parse(readFileSync(`${process.env.OUT}/bodies.json`, "utf8"));
  for (const [i, body] of bodies.entries()) writeFileSync(`${process.env.OUT}/look/api${i}.pdf`, await renderDocument(body));
  console.info("drawn", bodies.length);
}, 100000);
