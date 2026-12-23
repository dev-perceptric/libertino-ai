/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import type { Worker } from "node:worker_threads";
import { DocumentError } from "./errors";
import type { TDocumentErrorCode } from "./errors";

/** What the worker answers for one document. */
export type TWorkerAnswer = { id: number; file?: Uint8Array; code?: TDocumentErrorCode; characters?: string };

type TJob = {
  id: number;
  request: unknown;
  /** After this moment the API has stopped waiting */
  answerBy: number;
  finish: (result: Buffer | DocumentError) => void;
};

type TOptions = {
  createWorker: () => Worker;
  /** The longest one document may take */
  drawingMs?: number;
  /** The longest the API waits, below its own 30 seconds */
  answerMs?: number;
  mostWaiting?: number;
  /** Without documents for this long, the worker gives its memory back */
  idleMs?: number;
  /** Whether the server is about to run out of memory */
  isMemoryLow?: () => boolean;
  memoryCheckMs?: number;
};

const SPARE_BYTES = 48 * 1024 * 1024;

/** Whether little is left of the memory this server may use. A limit of 0 means there is none. */
export const isNearLimit = (used: number, limit: number): boolean => limit > 0 && used > limit - SPARE_BYTES;

/**
 * Draws documents one at a time in a worker, so a long one doesn't hold up people who are typing.
 * A worker that hangs, crashes or fills its memory is replaced, and the next document goes on.
 */
export class RenderQueue {
  private readonly options: Required<TOptions>;
  private readonly waiting: TJob[] = [];
  private current: TJob | undefined;
  private worker: Worker | undefined;
  private timer: NodeJS.Timeout | undefined;
  private memoryTimer: NodeJS.Timeout | undefined;
  private lastId = 0;

  constructor(options: TOptions) {
    this.options = {
      drawingMs: 20_000,
      answerMs: 25_000,
      mostWaiting: 20,
      idleMs: 10 * 60_000,
      isMemoryLow: () => false,
      memoryCheckMs: 100,
      ...options,
    };
  }

  /** `mostWaiting` lowers how many may wait before this one, for documents that can do without. */
  draw(request: unknown, mostWaiting = this.options.mostWaiting): Promise<Buffer> {
    if (this.waiting.length >= Math.min(mostWaiting, this.options.mostWaiting))
      return Promise.reject(new DocumentError("busy"));
    return new Promise((resolve, reject) => {
      const finish = (result: Buffer | DocumentError) => {
        if (result instanceof DocumentError) reject(result);
        else resolve(result);
      };
      this.lastId += 1;
      this.waiting.push({ id: this.lastId, request, answerBy: Date.now() + this.options.answerMs, finish });
      this.next();
    });
  }

  /** Stops the worker. */
  async close(): Promise<void> {
    clearTimeout(this.timer);
    clearInterval(this.memoryTimer);
    const { worker } = this;
    this.worker = undefined;
    await worker?.terminate();
  }

  private next(): void {
    if (this.current) return;
    clearTimeout(this.timer);
    const job = this.waiting.shift();
    if (!job) {
      this.timer = setTimeout(() => void this.close(), this.options.idleMs).unref();
      return;
    }
    this.current = job;
    const left = job.answerBy - Date.now();
    const { drawingMs, isMemoryLow, memoryCheckMs } = this.options;
    if (left <= 0) {
      this.finish(new DocumentError("busy"));
      return;
    }
    this.timer = setTimeout(() => void this.stop(left < drawingMs ? "busy" : "too_long"), Math.min(left, drawingMs));
    const wasLow = isMemoryLow();
    this.memoryTimer = setInterval(() => {
      if (isMemoryLow()) void this.stop(wasLow ? "busy" : "too_long");
    }, memoryCheckMs);
    this.worker ??= this.start();
    // oxlint-disable-next-line unicorn/require-post-message-target-origin -- a worker, not a window
    this.worker.postMessage({ id: job.id, request: job.request });
  }

  private finish(result: Buffer | DocumentError): void {
    const job = this.current;
    this.current = undefined;
    clearInterval(this.memoryTimer);
    job?.finish(result);
    // What a long document used stays with the worker until it ends
    if (this.options.isMemoryLow()) void this.close().then(() => this.next());
    else this.next();
  }

  /** Gives up on the current document. The next one starts once the memory of this one is free. */
  private async stop(code: TDocumentErrorCode): Promise<void> {
    await this.close();
    this.finish(new DocumentError(code));
  }

  private start(): Worker {
    const worker = this.options.createWorker();
    // An idle worker doesn't keep the server from stopping
    worker.unref();
    const lost = (code: TDocumentErrorCode) => {
      if (worker !== this.worker) return;
      this.worker = undefined;
      if (this.current) this.finish(new DocumentError(code));
    };
    worker.on("message", ({ id, file, code, characters }: TWorkerAnswer) => {
      if (worker !== this.worker || id !== this.current?.id) return;
      this.finish(
        file
          ? Buffer.from(file.buffer, file.byteOffset, file.byteLength)
          : new DocumentError(code ?? "failed", characters)
      );
    });
    worker.on("error", (error: NodeJS.ErrnoException) =>
      lost(error.code === "ERR_WORKER_OUT_OF_MEMORY" ? "too_long" : "failed")
    );
    worker.on("exit", () => lost("failed"));
    return worker;
  }
}
