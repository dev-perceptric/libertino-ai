/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

/** Longer than a dialog takes to close. */
const PATIENCE_MS = 1500;

/**
 * Gives the keyboard a new place after the button that had it is gone. A closing dialog lets go of the focus late, so
 * this waits until nothing has it. If people are somewhere else by then, they stay there.
 */
export const keepFocus = (find: () => HTMLElement | null | undefined): void => {
  const giveUpAt = performance.now() + PATIENCE_MS;
  const look = (): void => {
    const target = find();
    if (target && document.activeElement === document.body) target.focus();
    else if (performance.now() < giveUpAt) requestAnimationFrame(look);
  };
  requestAnimationFrame(look);
};
