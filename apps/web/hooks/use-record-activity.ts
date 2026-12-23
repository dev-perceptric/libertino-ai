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
import { RecordActivityService } from "@/services/record-activity.service";

const recordActivityService = new RecordActivityService();

const HISTORY_KEY = "RECORD_ACTIVITY";

/** The start of the keys of a record's history. */
const getHistoryKey = (workspaceSlug: string, recordType: string, recordId: string) =>
  `${HISTORY_KEY}_${workspaceSlug}_${recordType}_${recordId}`;

/** Who changed what on a record, newest first. */
export const useRecordActivity = (workspaceSlug: string, recordType: string, recordId: string, count: number) =>
  useSWR(
    `${getHistoryKey(workspaceSlug, recordType, recordId)}_${count}`,
    () =>
      loadRows(count, (limit, offset) =>
        recordActivityService.list(workspaceSlug, recordType, recordId, limit, offset)
      ),
    { keepPreviousData: true }
  );

/** Reload a record's history after a change that is written down. */
export const useReloadHistory = (workspaceSlug: string, recordType: string, recordId: string) => {
  const { mutate } = useSWRConfig();
  const start = getHistoryKey(workspaceSlug, recordType, recordId);
  return useCallback(() => mutate((key) => typeof key === "string" && key.startsWith(start)), [mutate, start]);
};
