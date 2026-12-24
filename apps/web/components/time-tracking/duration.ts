/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

/** A number of minutes as whole hours and the rest. Below zero it's one minus in front of the whole thing. */
export const splitDuration = (total: number) => {
  const all = Math.round(Math.abs(total));
  return { sign: total < 0 && all ? "-" : "", hours: Math.floor(all / 60), minutes: all % 60 };
};
