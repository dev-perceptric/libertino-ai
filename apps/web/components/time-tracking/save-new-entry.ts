/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import type { TNewTimeEntry, TTimeEntry } from "@plane/types";
// services
import { TimeTrackingService } from "@/services/time-tracking.service";
import { TimeWeeksService } from "@/services/time-weeks.service";
// local imports
import { today } from "./helper";

const timeTrackingService = new TimeTrackingService();
const timeWeeksService = new TimeWeeksService();

const isSaved = (entry: TTimeEntry, { minutes, split, date, note, project_id, issue_id, user_id }: TNewTimeEntry) =>
  // Hours that didn't fit on the line are in an entry of their own
  (split ? entry.minutes <= minutes : entry.minutes === minutes) &&
  entry.date === date &&
  entry.note === note &&
  entry.project_id === project_id &&
  entry.issue_id === (issue_id ?? null) &&
  (!user_id || entry.user_id === user_id);

/**
 * Saves new time once, however often it's asked. When the answer to an earlier try got lost and someone changed the
 * hours since, the server still has the old ones. Then it changes those.
 */
export const saveNewEntry = async (workspaceSlug: string, data: TNewTimeEntry & { id: string }): Promise<void> => {
  const entry = await timeWeeksService.addEntry(workspaceSlug, data, today());
  if (isSaved(entry, data)) return;
  const { id, ...changes } = data;
  await timeTrackingService.updateEntry(workspaceSlug, id, changes);
};
