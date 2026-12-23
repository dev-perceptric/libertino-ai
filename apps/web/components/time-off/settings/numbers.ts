/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

const MOST = 999;

/** "12,5" and "12.5" are the same number. Undefined when it's something the server would refuse. */
export const toDays = (text: string): number | undefined => {
  const clean = text.trim().replace(",", ".");
  const number = Number(clean);
  return clean && number >= 0 && number <= MOST ? number : undefined;
};
