/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { expect, it, vi } from "vitest";

const draw = vi.hoisted(() => vi.fn());
vi.mock("@/lib/documents/render-queue", () => ({
  isNearLimit: vi.fn(),
  RenderQueue: class {
    draw = draw;
  },
}));

const { renderInWorker } = await import("@/lib/documents/render-in-worker");

it("lets previews fill only a part of the queue", () => {
  for (const [request, most] of [
    [{ template: "sample" }, 10],
    [{ template: "invoice" }, undefined],
    [{ template: "invoice", data: { is_draft: true } }, 10],
    [{ template: "invoice", data: null }, undefined],
    [undefined, undefined],
  ] as const) {
    void renderInWorker(request);
    expect(draw).toHaveBeenLastCalledWith(request, most);
  }
});
