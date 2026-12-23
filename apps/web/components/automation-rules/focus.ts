/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

/** What someone fills in, before the buttons around it. */
const FOCUSABLE = ["input, textarea, [role=combobox]", "button"];

/** Puts the keyboard on the first of these that's there and can be used. */
export const focusFirst = (element: Element | null | undefined, selectors: string[] = FOCUSABLE): boolean => {
  const target = selectors
    .map((selector) => element?.querySelector<HTMLElement>(`:is(${selector}):not(:disabled, [aria-disabled=true])`))
    .find(Boolean);
  target?.focus({ preventScroll: true });
  target?.scrollIntoView({ block: "nearest" });
  return Boolean(target);
};
