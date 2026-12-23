/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { parentPort } from "node:worker_threads";
import { DocumentError } from "./errors";
import { renderDocument } from "./render";
import type { TWorkerAnswer } from "./render-queue";

const draw = async ({ id, request }: { id: number; request: unknown }): Promise<TWorkerAnswer> => {
  try {
    return { id, file: new Uint8Array(await renderDocument(request)) };
  } catch (error) {
    if (error instanceof DocumentError) return { id, code: error.code, characters: error.characters };
    // The name and place of the mistake, never its text: that can hold a part of the document
    const { name, stack = "" } = error as Error;
    console.error(
      `DOCUMENTS: ${name}`,
      stack
        .split("\n")
        .filter((line) => line.startsWith("    at "))
        .slice(0, 5)
    );
    return { id, code: "failed" };
  }
};

parentPort?.on("message", (message: { id: number; request: unknown }) => {
  void draw(message).then((answer) =>
    parentPort?.postMessage(answer, answer.file ? [answer.file.buffer as ArrayBuffer] : [])
  );
});
