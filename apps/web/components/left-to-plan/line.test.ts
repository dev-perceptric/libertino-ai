/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

// Run it with: pnpm --filter=@plane/i18n exec tsx --tsconfig ../../apps/web/tsconfig.json --test ../../apps/web/components/left-to-plan/line.test.ts

import assert from "node:assert/strict";
import { test } from "node:test";
import type { TBookingLines } from "@plane/types";
import { getLineId, getLineToSend, keepLine } from "./line";

const linesOf = (picked: string | null, ...ids: string[]) =>
  ({ picked_id: picked, lines: ids.map((id) => ({ id })) }) as unknown as TBookingLines;

/** What's shown and what's sent has to be the same line, where the server fills in what isn't sent. */
const check = (picked: string | null | undefined, data: TBookingLines, expected: string | null) => {
  const sent = getLineToSend(picked, data);
  assert.equal(getLineId(picked, data), expected);
  assert.equal(sent === undefined ? data.picked_id : sent, expected);
};

test("a line from the list stays when a project is picked for it", () => {
  const kept = keepLine("design", undefined);
  check(kept, linesOf(null, "design", "building"), "design");
});

test("a line that isn't in the new project makes place for the one the server takes", () => {
  check(keepLine("design", undefined), linesOf("window", "window"), "window");
  check(keepLine("design", undefined), linesOf(null, "window", "door"), null);
});

test("a booking that gets other work leaves its own line to the server", () => {
  const kept = keepLine("design", "design");
  check(kept, linesOf("design", "design", "building"), "design");
  check(kept, linesOf("logo", "logo"), "logo");
  // Of a budget the reader can't open
  check(kept, linesOf("design"), "design");
  // Without a line of its own it gets the only one there is
  check(keepLine(null, null), linesOf("logo", "logo"), "logo");
});

test("what someone picked here isn't lost with other work", () => {
  check(keepLine("building", "design"), linesOf("design", "design", "building"), "building");
  check(keepLine(null, "design"), linesOf("design", "design", "building"), null);
});

test("before the lines are there, only what was picked goes along", () => {
  assert.equal(getLineToSend("design", undefined), "design");
  assert.equal(getLineToSend(undefined, undefined), undefined);
  assert.equal(getLineToSend(null, undefined), null);
});
