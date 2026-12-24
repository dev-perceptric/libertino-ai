/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

// Run it with: pnpm --filter=@plane/i18n exec tsx --tsconfig ../../apps/web/tsconfig.json --test ../../apps/web/components/time-tracking/duration.test.ts

import assert from "node:assert/strict";
import { test } from "node:test";
import { splitDuration } from "./duration";

const split = (total: number) => {
  const { sign, hours, minutes } = splitDuration(total);
  return `${sign}${hours}:${minutes}`;
};

test("hours past the plan have one minus, and as many hours as without it", () => {
  assert.equal(split(-30), "-0:30");
  assert.equal(split(-90), "-1:30");
  assert.equal(split(-60), "-1:0");
  assert.equal(split(-5310), "-88:30");
});

test("other hours stay as they were", () => {
  assert.equal(split(0), "0:0");
  assert.equal(split(150), "2:30");
  assert.equal(split(59.6), "1:0");
  assert.equal(split(-0.2), "0:0");
});
