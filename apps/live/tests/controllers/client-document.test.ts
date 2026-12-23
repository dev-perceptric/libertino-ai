/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { request } from "node:http";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { crc32, deflateSync } from "node:zlib";
import express from "express";
import sharp from "sharp";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { registerController } from "@plane/decorators";

const mocks = vi.hoisted(() => ({ draw: vi.fn(), info: vi.fn(), error: vi.fn(), warn: vi.fn() }));

vi.mock("@/env", () => ({ env: { LIVE_SERVER_SECRET_KEY: "test-live-secret", API_BASE_URL: "http://api.test" } }));
vi.mock("@/services/user.service", () => ({ UserService: vi.fn() }));
vi.mock("@/lib/documents/render-in-worker", () => ({ renderInWorker: mocks.draw }));
vi.mock("@plane/logger", () => ({ logger: { info: mocks.info, error: mocks.error, warn: mocks.warn } }));

const { ClientDocumentController } = await import("@/controllers/client-document.controller");
const { DocumentController } = await import("@/controllers/document.controller");
const { DocumentError } = await import("@/lib/documents/errors");
const { documentRequests } = await import("@/lib/documents/requests");

const KEY = { "live-server-secret-key": "test-live-secret" };
const JSON_TYPE = { "Content-Type": "application/json" };

let server: Server;
let baseUrl: string;

beforeAll(async () => {
  // In the same order as src/server.ts
  const app = express();
  app.use("/live/documents", documentRequests());
  app.use(express.json());
  const router = express.Router();
  registerController(router, ClientDocumentController);
  registerController(router, DocumentController);
  app.use("/live", router);
  server = app.listen(0);
  await new Promise((resolve) => {
    server.once("listening", resolve);
  });
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}/live`;
});

afterAll(
  () =>
    new Promise((resolve) => {
      server.close(resolve);
    })
);

beforeEach(() => {
  vi.clearAllMocks();
  mocks.draw.mockResolvedValue(Buffer.from("%PDF-1.7"));
});

const post = (path: string, body: string | Buffer, headers: Record<string, string> = {}) =>
  fetch(`${baseUrl}${path}`, {
    method: "POST",
    headers: { ...JSON_TYPE, ...headers },
    body: typeof body === "string" ? body : new Uint8Array(body),
  });

const DOCUMENT = {
  template: "sample",
  language: "en",
  style: { name: "Northside Studio" },
  data: { date: "2026-12-23" },
};

describe("POST /documents/", () => {
  it("answers the PDF", async () => {
    const response = await post("/documents/", JSON.stringify(DOCUMENT), KEY);
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("application/pdf");
    expect(await response.text()).toBe("%PDF-1.7");
    expect(mocks.draw).toHaveBeenCalledWith(DOCUMENT);
  });

  it.each([{}, { "live-server-secret-key": "wrong" }, { "live-server-secret-key": "" }, { Cookie: "session=1" }])(
    "refuses %j",
    async (headers) => {
      for (const path of ["/documents/", "/documents", "/documents/logo/", "/Documents/", "//documents/"])
        // oxlint-disable-next-line no-await-in-loop
        expect([path, (await post(path, "{}", headers as Record<string, string>)).status]).toEqual([path, 401]);
      expect(mocks.draw).not.toHaveBeenCalled();
    }
  );

  it("checks the key before it reads the body", async () => {
    // Announces 3 MB and sends none of it: only a server that doesn't wait for the body can answer
    const { port } = server.address() as AddressInfo;
    const headers = { ...JSON_TYPE, "Content-Length": String(3 * 1024 * 1024) };
    const status = await new Promise((resolve, reject) => {
      const call = request({ port, path: "/live/documents/", method: "POST", headers }, (response) => {
        resolve(response.statusCode);
        call.destroy();
      });
      call.on("error", reject);
      call.flushHeaders();
    });
    expect(status).toBe(401);
  });

  it("takes 1.5 MB here and still 100 kB elsewhere", async () => {
    const big = JSON.stringify({ ...DOCUMENT, data: "x".repeat(1.5 * 1024 * 1024) });
    expect((await post("/documents/", big, KEY)).status).toBe(200);
    expect((await post("/convert-document/", big, KEY)).status).toBe(413);
    const tooBig = JSON.stringify({ ...DOCUMENT, data: "x".repeat(2.1 * 1024 * 1024) });
    expect((await post("/documents/", tooBig, KEY)).status).toBe(413);
  });

  it.each([
    ["invalid_document", 400],
    ["unknown_template", 404],
    ["too_long", 422],
    ["busy", 503],
    ["failed", 500],
  ] as const)("answers %s with %i", async (code, status) => {
    mocks.draw.mockRejectedValue(new DocumentError(code));
    const response = await post("/documents/", JSON.stringify(DOCUMENT), KEY);
    expect([response.status, await response.json()]).toEqual([status, { error: code }]);
  });

  it("names the letters it can't show", async () => {
    mocks.draw.mockRejectedValue(new DocumentError("unsupported_characters", "שלם"));
    const response = await post("/documents/", JSON.stringify(DOCUMENT), KEY);
    expect([response.status, await response.json()]).toEqual([
      422,
      { error: "unsupported_characters", characters: "שלם" },
    ]);
  });

  it("answers 500 for anything else, without its text", async () => {
    mocks.draw.mockRejectedValue(new Error("secret detail"));
    const response = await post("/documents/", JSON.stringify(DOCUMENT), KEY);
    expect([response.status, await response.json()]).toEqual([500, { error: "failed" }]);
  });

  it("writes nothing of the document in the log", async () => {
    await post("/documents/", JSON.stringify(DOCUMENT), KEY);
    mocks.draw.mockRejectedValue(new DocumentError("unsupported_characters", "שלם"));
    await post("/documents/", JSON.stringify(DOCUMENT), KEY);
    const log = JSON.stringify([mocks.info.mock.calls, mocks.warn.mock.calls, mocks.error.mock.calls]);
    expect(log).toContain("sample");
    expect(log).not.toMatch(/Northside|2026-12-23|שלם/);
  });
});

describe("POST /documents/logo/", () => {
  const picture = (width: number, height: number) =>
    sharp({ create: { width, height, channels: 4, background: { r: 200, g: 0, b: 0, alpha: 0.5 } } });

  const small = async (body: Buffer) => {
    const response = await post("/documents/logo/", body, { ...KEY, "Content-Type": "application/octet-stream" });
    const answer = (await response.json()) as { logo?: string; error?: string };
    return { status: response.status, answer };
  };

  it.each(["png", "jpeg", "webp", "gif"] as const)("makes a small PNG of a %s", async (format) => {
    const { status, answer } = await small(await picture(1200, 300).toFormat(format).toBuffer());
    expect(status).toBe(200);
    expect(answer.logo).toMatch(/^data:image\/png;base64,/);
    const { width, height, hasAlpha } = await sharp(Buffer.from(answer.logo!.split(",")[1], "base64")).metadata();
    expect([width, height]).toEqual([480, 120]);
    if (format === "png" || format === "webp") expect(hasAlpha).toBe(true);
  });

  it("keeps tall logos within the room, and small ones as they are", async () => {
    const size = async (width: number, height: number) => {
      const { answer } = await small(await picture(width, height).png().toBuffer());
      const made = await sharp(Buffer.from(answer.logo!.split(",")[1], "base64")).metadata();
      return [made.width, made.height];
    };
    expect(await size(400, 800)).toEqual([80, 160]);
    expect(await size(40, 20)).toEqual([40, 20]);
  });

  it.each([
    ["an SVG", Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"/>`)],
    ["text", Buffer.from("hello")],
    ["nothing", Buffer.alloc(0)],
    ["half a PNG", Buffer.from("89504e470d0a1a0a0000", "hex")],
  ])("refuses %s", async (_name, body) => {
    expect(await small(body)).toEqual({ status: 400, answer: { error: "invalid_logo" } });
  });

  it("refuses a picture that would fill the memory", async () => {
    // A whole black and white picture, made by hand: sharp needs half a minute for it on a busy machine
    const side = 20000;
    const chunk = (type: string, data: Buffer) => {
      const body = Buffer.concat([Buffer.from(type), data]);
      const [length, sum] = [Buffer.alloc(4), Buffer.alloc(4)];
      length.writeUInt32BE(data.length);
      sum.writeUInt32BE(crc32(body));
      return Buffer.concat([length, body, sum]);
    };
    const header = Buffer.alloc(13);
    header.writeUInt32BE(side, 0);
    header.writeUInt32BE(side, 4);
    header[8] = 1;
    const huge = Buffer.concat([
      Buffer.from("89504e470d0a1a0a", "hex"),
      chunk("IHDR", header),
      chunk("IDAT", deflateSync(Buffer.alloc(side * (side / 8 + 1)))),
      chunk("IEND", Buffer.alloc(0)),
    ]);
    expect(await sharp(huge, { limitInputPixels: false }).metadata()).toMatchObject({ width: side, height: side });
    expect(await small(huge)).toEqual({ status: 400, answer: { error: "invalid_logo" } });
  });

  it("takes up to 10 MB", async () => {
    expect((await small(Buffer.alloc(10 * 1024 * 1024))).status).toBe(400);
    const response = await post("/documents/logo/", Buffer.alloc(10 * 1024 * 1024 + 1), KEY);
    expect(response.status).toBe(413);
  });
});
