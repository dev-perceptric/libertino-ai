import http from "node:http";
import { createElement as h } from "react";
import { it, expect } from "vitest";
import { Document, Page, pdf } from "@react-pdf/renderer";
import { RichText, htmlSchema } from "@/lib/documents/rich-text";
import { renderDocument } from "@/lib/documents/render";
import { loadFonts } from "@/lib/documents/fonts";
import { prepare } from "@/lib/documents/characters";

it("never fetches", async () => {
  const hits: string[] = [];
  const server = http.createServer((q, r) => { hits.push(q.url!); r.end("x"); }).listen(0, "127.0.0.1");
  await new Promise((r) => server.once("listening", r));
  const u = `http://127.0.0.1:${(server.address() as any).port}`;
  const e = (s: string) => s.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");
  const img = (n: string) => `<img src="${u}/${n}">`;
  const cases = [img("plain"), e(img("once")), e(e(img("twice"))), `<style>p{background:url(${u}/css)}</style><p style="background-image:url(${u}/st)">a</p>`,
    `<link rel=stylesheet href="${u}/link">`, `<iframe src="${u}/f"></iframe>`, `<svg><image href="${u}/svg"/></svg>`,
    `\uFE64img src="${u}/compat"\uFE65`, `<a href="file:///etc/passwd">f</a><a href="javascript:alert(1)">j</a>`,
    `<pre>${e(img("pre"))}</pre>`, `<p><!--><img src="${u}/cmt">--></p>`, `<table><style><!--</style>${img("mx")}--></table>`];
  const letters = await loadFonts();
  const out: string[] = [];
  for (const c of cases) {
    const html = prepare(htmlSchema.parse(c), letters);
    const b = Buffer.from(await (await pdf(h(Document, null, h(Page, { style: { fontFamily: "Document Inter" } }, h(RichText, { html })))).toBlob()).arrayBuffer()).toString("latin1");
    out.push(`${b.includes("javascript:")} ${b.includes("file:///")} ${b.startsWith("%PDF")}`);
  }
  const style = { name: "N", logo: "", accent_color: "#0f766e", font: "inter", page_size: "A4", footer: "x" };
  const req = { template: "sample", language: "en", style, data: { date: "2026-12-23", currency: "USD" } };
  await renderDocument(req);
  const t = Date.now(); for (let i = 0; i < 5; i++) await renderDocument(req);
  process.stderr.write(`HITS ${JSON.stringify(hits)} ${JSON.stringify(out)} ms each ${(Date.now() - t) / 5}\n`);
  await expect(renderDocument({ ...req, style: { ...style, logo: `${u}/logo.png` } })).rejects.toThrow();
  await expect(renderDocument({ ...req, template: "__proto__" })).rejects.toThrow();
  server.close();
  expect(hits).toEqual([]);
}, 80000);
