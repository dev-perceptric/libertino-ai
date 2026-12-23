/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

/** Checkboxes hide until someone points at their row. With a finger or the keyboard they always need to be there. */
export const REVEALED =
  "focus-within:pointer-events-auto focus-within:opacity-100 pointer-coarse:pointer-events-auto pointer-coarse:opacity-100";

/** Once something is selected, the rest shows where to click. */
export const SHOWN = "pointer-events-auto opacity-100";
