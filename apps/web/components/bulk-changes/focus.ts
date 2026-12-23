/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

/** The strip that says how the last change went. */
export const STATUS_ID = "bulk-change-status";

/** For when the button that had the focus is gone: the first checkbox of the list, or the page without one. */
export const focusList = (): void => {
  const main = document.querySelector<HTMLElement>("main");
  const checkbox = main?.querySelector<HTMLElement>("[role='checkbox']");
  if (main && !checkbox) main.tabIndex = -1;
  (checkbox ?? main)?.focus({ preventScroll: true });
};

/** To Undo, once it's done. */
export const focusStatus = (): void => {
  const status = document.getElementById(STATUS_ID);
  if (status) status.focus();
  else focusList();
};
