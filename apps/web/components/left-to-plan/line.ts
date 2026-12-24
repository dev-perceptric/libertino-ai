/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import type { TBookingLines } from "@plane/types";

/** What someone picked: a line, null for none, or undefined while they left it to the server. */
type TPicked = string | null | undefined;

const isThere = (lineId: string, data: TBookingLines) => data.lines.some(({ id }) => id === lineId);

/** The line someone picked, or else the one the server takes. Null: none. */
export const getLineId = (picked: TPicked, data: TBookingLines | undefined): string | null => {
  if (picked === null || !data) return null;
  return picked && isThere(picked, data) ? picked : data.picked_id;
};

/** What stays picked when the booking gets other work. `saved` is the line it's on now, undefined for a new booking.
 * The server keeps that one while it fits, so only a line that someone picked here has to be remembered. */
export const keepLine = (picked: TPicked, saved: string | null | undefined): TPicked =>
  picked === saved ? undefined : picked;

/** What goes along when saving. Undefined leaves it to the server, which takes the line that's on screen. */
export const getLineToSend = (picked: TPicked, data: TBookingLines | undefined): TPicked =>
  picked && data && !isThere(picked, data) ? undefined : picked;
