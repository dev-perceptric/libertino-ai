/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { Worker } from "node:worker_threads";
import { RenderQueue } from "./render-queue";

// The server runs with 512 MB, so a document that needs too much ends here and not the whole server.
// Setting --max-old-space-size in NODE_OPTIONS turns this limit off: V8 then uses that one for every thread.
const WORKER_MEMORY_MB = 256;

const queue = new RenderQueue({
  // Both files end up next to each other in dist, see tsdown.config.ts
  createWorker: () =>
    new Worker(new URL("./document-worker.mjs", import.meta.url), {
      resourceLimits: { maxOldGenerationSizeMb: WORKER_MEMORY_MB },
    }),
});

/** Draws a document in the background. Fails with a `DocumentError`. */
export const renderInWorker = (request: unknown): Promise<Buffer> => queue.draw(request);
