/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

// plane imports
import type { THoursChange, TWorkingHours } from "@plane/types";
// local imports
import { getComingHours, useHoursText } from "./helper";

/** The next hours that were agreed on and haven't started yet. */
export function ComingHours(props: { changes: THoursChange[]; calendars: TWorkingHours["calendars"] }) {
  const { changes, calendars } = props;
  const { formatChange } = useHoursText();
  // derived values
  const [next] = getComingHours(changes);
  if (!next) return null;

  return <p className="text-caption-md-regular text-secondary">{formatChange(next, changes, calendars)}</p>;
}
