/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useCallback } from "react";
import useSWR, { useSWRConfig } from "swr";
// helpers
import { loadRows } from "@/helpers/load-rows.helper";
// services
import type { TNoteSubject } from "@/services/team-note.service";
import { TeamNoteService } from "@/services/team-note.service";

const teamNoteService = new TeamNoteService();

const TIMELINE_KEY = "TIMELINE";

/** What happened on a deal or at a client, newest first. With `onlyNotes`, what the team wrote. */
export const useTimeline = (
  workspaceSlug: string,
  subject: TNoteSubject,
  { onlyNotes, count }: { onlyNotes: boolean; count: number }
) =>
  useSWR(
    `${TIMELINE_KEY}_${workspaceSlug}_${subject.type}_${subject.id}_${onlyNotes ? "notes" : "all"}_${count}`,
    () =>
      loadRows(count, (limit, offset) =>
        teamNoteService.timeline(workspaceSlug, subject, { limit, offset, ...(onlyNotes ? { kind: "note" } : {}) })
      ),
    { keepPreviousData: true }
  );

/** Reload the timelines after a note was written, changed or deleted. */
export const useReloadTimelines = () => {
  const { mutate } = useSWRConfig();
  return useCallback(
    () => mutate((key) => typeof key === "string" && key.startsWith(`${TIMELINE_KEY}_`)),
    [mutate]
  );
};
