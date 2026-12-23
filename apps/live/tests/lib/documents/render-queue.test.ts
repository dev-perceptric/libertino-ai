/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { Worker } from "node:worker_threads";
import { afterEach, describe, expect, it, vi } from "vitest";
import { RenderQueue } from "@/lib/documents/render-queue";

// Stands in for the real worker: does what the request says
const FAKE = `
  const { parentPort, threadId } = require("node:worker_threads");
  let running = 0;
  parentPort.on("message", async ({ id, request }) => {
    running += 1;
    const together = running;
    if (request.crash) process.exit(3);
    if (request.throw) throw new Error("broken");
    if (request.hang) for (;;) {}
    await new Promise((resolve) => setTimeout(resolve, request.wait ?? 0));
    running -= 1;
    if (request.code) return parentPort.postMessage({ id, code: request.code, characters: request.characters });
    parentPort.postMessage({ id, file: new TextEncoder().encode([request.name, threadId, together].join(" ")) });
  });`;

const queues: RenderQueue[] = [];
const workers: Worker[] = [];
const queueOf = (options: Partial<ConstructorParameters<typeof RenderQueue>[0]> = {}) => {
  const queue = new RenderQueue({
    createWorker: () => {
      const worker = new Worker(FAKE, { eval: true });
      workers.push(worker);
      return worker;
    },
    ...options,
  });
  queues.push(queue);
  return queue;
};

afterEach(async () => {
  await Promise.all(queues.splice(0).map((queue) => queue.close()));
  workers.length = 0;
});

const text = async (file: Promise<Buffer>) => (await file).toString();

describe("the drawing queue", () => {
  it("draws one at a time, in one worker that stays", async () => {
    const queue = queueOf();
    const files = await Promise.all(["a", "b", "c"].map((name) => text(queue.draw({ name, wait: 20 }))));
    files.push(await text(queue.draw({ name: "d" })));
    expect(files.map((file) => file.split(" ")[0])).toEqual(["a", "b", "c", "d"]);
    expect(files.every((file) => file.endsWith(" 1"))).toBe(true);
    expect(workers).toHaveLength(1);
  });

  it("starts nothing before the first document", () => {
    queueOf();
    expect(workers).toHaveLength(0);
  });

  it("passes on why a document can't be drawn, and goes on", async () => {
    const queue = queueOf();
    const refused = queue.draw({ code: "unsupported_characters", characters: "ש" });
    const next = queue.draw({ name: "next" });
    await expect(refused).rejects.toMatchObject({ code: "unsupported_characters", characters: "ש" });
    expect(await text(next)).toMatch(/^next/);
  });

  it("stops a drawing that takes too long and goes on with the next", async () => {
    const queue = queueOf({ drawingMs: 400 });
    const slow = queue.draw({ hang: true });
    const next = queue.draw({ name: "next" });
    await expect(slow).rejects.toMatchObject({ code: "too_long" });
    expect(await text(next)).toMatch(/^next/);
    expect(workers).toHaveLength(2);
  });

  it.each([
    ["stops", { crash: true }],
    ["fails", { throw: true }],
  ])("goes on after a worker that %s", async (_name, request) => {
    const queue = queueOf();
    const broken = queue.draw(request);
    const next = queue.draw({ name: "next" });
    await expect(broken).rejects.toMatchObject({ code: "failed" });
    expect(await text(next)).toMatch(/^next/);
  });

  it("calls a document that fills the memory too long, and goes on", async () => {
    // Node options of the machine running the tests can turn off the real limit
    const queue = queueOf();
    const big = queue.draw({ wait: 5000 });
    const next = queue.draw({ name: "next" });
    workers[0].emit("error", Object.assign(new Error("full"), { code: "ERR_WORKER_OUT_OF_MEMORY" }));
    await expect(big).rejects.toMatchObject({ code: "too_long" });
    expect(await text(next)).toMatch(/^next/);
    await workers[0].terminate();
  });

  it("says busy when the answer would come too late", async () => {
    const queue = queueOf({ answerMs: 1200, drawingMs: 5000 });
    const first = queue.draw({ name: "first", wait: 200 });
    // Gets what's left of the 1.2 seconds once the first is done, the third gets nothing
    const second = queue.draw({ name: "second", wait: 5000 });
    const third = queue.draw({ name: "third", wait: 10 });
    await expect(second).rejects.toMatchObject({ code: "busy" });
    expect(await text(first)).toMatch(/^first/);
    await expect(third).rejects.toMatchObject({ code: "busy" });
    expect(await text(queue.draw({ name: "fourth" }))).toMatch(/^fourth/);
  });

  it("holds a limited number of waiting documents", async () => {
    const queue = queueOf({ mostWaiting: 2 });
    const kept = [0, 1, 2].map((name) => queue.draw({ name, wait: 30 }));
    await expect(queue.draw({ name: "one too many" })).rejects.toMatchObject({ code: "busy" });
    expect(await Promise.all(kept)).toHaveLength(3);
  });

  it("gives the memory back after a while without documents", async () => {
    const queue = queueOf({ idleMs: 50 });
    await queue.draw({ name: "a" });
    const stopped = vi.fn();
    workers[0].once("exit", stopped);
    await vi.waitFor(() => expect(stopped).toHaveBeenCalled());
    expect(await text(queue.draw({ name: "b" }))).toMatch(/^b/);
    expect(workers).toHaveLength(2);
  });
});
