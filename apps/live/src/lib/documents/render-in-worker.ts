/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { Worker } from "node:worker_threads";
import { isNearLimit, RenderQueue } from "./render-queue";

// Setting --max-old-space-size in NODE_OPTIONS turns this limit off: V8 then uses that one for every thread.
const WORKER_MEMORY_MB = 256;

// That limit only counts JavaScript objects. Most of a long document is outside of them, in layout and fonts, so
// the memory of the whole server is watched too: a document may fail, people who are editing may not.
const isMemoryLow = (): boolean => isNearLimit(process.memoryUsage.rss(), process.constrainedMemory());

const queue = new RenderQueue({
  isMemoryLow,
  // Both files end up next to each other in dist, see tsdown.config.ts
  createWorker: () =>
    new Worker(new URL("./document-worker.mjs", import.meta.url), {
      resourceLimits: { maxOldGenerationSizeMb: WORKER_MEMORY_MB },
    }),
});

// Half of the queue, so there's always room for a document that goes to a client
const MOST_PREVIEWS_WAITING = 10;

/** Something to look at first: the sample, or the draft of an invoice. */
const isPreview = (request: unknown): boolean => {
  const { template, data } = (request ?? {}) as { template?: unknown; data?: { is_draft?: unknown } };
  return template === "sample" || data?.is_draft === true;
};

/** Draws a document in the background. Fails with a `DocumentError`. */
export const renderInWorker = (request: unknown): Promise<Buffer> =>
  queue.draw(request, isPreview(request) ? MOST_PREVIEWS_WAITING : undefined);
