/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

/* oxlint-disable no-await-in-loop -- one drawing after the other, as in the app */
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { Document, Page, pdf } from "@react-pdf/renderer";
import { PDFParse } from "pdf-parse";
import { createElement } from "react";
import { beforeAll, describe, expect, it } from "vitest";
import { fontStack, loadFonts } from "@/lib/documents/fonts";
import { cleanHtml, RichText } from "@/lib/documents/rich-text";

beforeAll(async () => {
  await loadFonts();
});

const draw = async (html: string) => {
  const page = createElement(
    Page,
    { size: "A4", style: { padding: 40, fontSize: 10, fontFamily: fontStack("inter", "en") } },
    createElement(RichText, { html })
  );
  const blob = await pdf(createElement(Document, {}, page)).toBlob();
  return Buffer.from(await blob.arrayBuffer());
};

const read = async (html: string) => {
  const file = await draw(html);
  const { text } = await new PDFParse(new Uint8Array(file)).getText();
  return { text: text.replace(/-- 1 of 1 --/, "").trim(), raw: file.toString("latin1") };
};

describe("rich text", () => {
  it("keeps paragraphs, headings, lists, tables and links", async () => {
    const { text, raw } = await read(`
      <h2>What you get</h2><p>A <strong>bold</strong> and <em>slanted</em> word.<br>Next line</p>
      <ul><li><p>First</p></li><li>Second<ul><li>Inside</li></ul></li></ul><ol><li>One</li><li>Two</li></ol>
      <table><tbody><tr><th><p>Phase</p></th><th><p>Weeks</p></th></tr><tr><td colspan="2"><p>Design</p></td></tr></tbody></table>
      <blockquote><p>Quoted</p></blockquote><p><a href="https://northside.test/plan">The plan</a></p>`);
    for (const part of ["What you get", "A bold and slanted word.", "Next line", "Phase", "Weeks", "Design", "Quoted"])
      expect(text).toContain(part);
    expect(text).toMatch(/•\s*First[\s\S]*•\s*Second[\s\S]*•\s*Inside[\s\S]*1\.\s*One[\s\S]*2\.\s*Two/);
    expect(raw).toContain("(https://northside.test/plan)");
    expect(raw).toMatch(/Inter-Bold/);
    expect(raw).toMatch(/Inter-Italic/);
  });

  it("shows special characters as people typed them", async () => {
    const { text } = await read("<p>Tom &amp; Jerry &lt;3 &euro;5 &mdash; &#8222;ja&#8220; caf&eacute;&nbsp;x</p>");
    expect(text.replace("\u00A0", " ")).toBe("Tom & Jerry <3 €5 — „ja“ café x");
  });

  it("keeps only links people can follow", async () => {
    const { raw, text } = await read(
      `<p><a href="mailto:hi@northside.test">Mail</a> <a href="javascript:alert(1)">Bad</a> <a href="file:///etc/passwd">File</a> <a href="/settings">Inside</a> <a>None</a></p>`
    );
    expect(raw).toContain("(mailto:hi@northside.test)");
    expect(raw).not.toMatch(/javascript|passwd|settings/);
    for (const word of ["Mail", "Bad", "File", "Inside", "None"]) expect(text).toContain(word);
  });

  it("never opens an address from the text", async () => {
    let requests = 0;
    const server = createServer((_request, response) => {
      requests += 1;
      response.end("x");
    });
    await new Promise<void>((resolve) => {
      server.listen(0, "127.0.0.1", resolve);
    });
    const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const { text } = await read(`
      <link rel="stylesheet" href="${url}/a.css"><style>li { list-style: url(${url}/b.png) } p { background: url(${url}/c.png) }</style>
      <p style="background-image:url(${url}/d.png)">Safe</p><img src="${url}/e.png"><iframe src="${url}/f"></iframe>
      <ul style="list-style: url(${url}/g.png)"><li>Item</li></ul><svg><image href="${url}/h.png"/></svg>
      <video src="${url}/i.mp4"></video><object data="${url}/j"></object><script>fetch("${url}/k")</script>`);
    await new Promise((resolve) => {
      setTimeout(resolve, 100);
    });
    server.close();
    expect(requests).toBe(0);
    expect(text).toContain("Safe");
    expect(text).toContain("Item");
    expect(text).not.toMatch(/fetch|list-style/);
  });

  it("draws broken HTML instead of failing", async () => {
    for (const html of [
      "",
      "just text",
      "<td>Alone</td>",
      "<li>Loose</li>",
      "<p>Open <b>bold",
      "<table></table>",
      "<tr><td>a</td></tr>",
    ]) {
      const { text } = await read(html);
      expect(text).toContain(html.replace(/<[^>]*>/g, "").trim());
    }
  });

  it("gives the same text when it's cleaned twice", () => {
    const html = `<p class="x" onclick="y">a &amp; b &lt;c&gt; <a href="https://a.test/?a=1&amp;b=2">d</a></p>`;
    const once = cleanHtml(html);
    expect(once).toBe(`<p>a &amp; b &lt;c&gt; <a href="https://a.test/?a=1&amp;b=2">d</a></p>`);
    expect(cleanHtml(once)).toBe(once);
  });
});
