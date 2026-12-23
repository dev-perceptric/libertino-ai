/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useCallback } from "react";
// hooks
import { useReloadApprovals } from "@/hooks/use-approvals";
import { useReloadHistory } from "@/hooks/use-record-activity";
import { useReloadTimeOff } from "@/hooks/use-time-off";

/** Loads everything again that a change to time off touches: the page, the inbox and the history. */
export const useReloadAll = (workspaceSlug: string) => {
  const reloadTimeOff = useReloadTimeOff();
  const reloadApprovals = useReloadApprovals();
  // Without an id it's the history of every request
  const reloadHistory = useReloadHistory(workspaceSlug, "time_off", "");
  return useCallback(async (): Promise<void> => {
    await Promise.all([reloadTimeOff(), reloadApprovals(), reloadHistory()]);
  }, [reloadApprovals, reloadHistory, reloadTimeOff]);
};
