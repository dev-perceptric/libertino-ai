/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useCallback } from "react";
import useSWR, { useSWRConfig } from "swr";
// plane imports
import { EUserPermissions, EUserPermissionsLevel } from "@plane/constants";
import type { TBulkChange, TBulkChangeInput, TBulkChangeState, TBulkPreview } from "@plane/types";
// hooks
import { useUserPermissions } from "@/hooks/store/user";
// services
import { BulkChangesService } from "@/services/bulk-changes.service";

const bulkChangesService = new BulkChangesService();

const TEAM = [EUserPermissions.ADMIN, EUserPermissions.MEMBER];

const BUSY: ReadonlySet<TBulkChangeState> = new Set(["waiting", "running", "undoing"]);

/** A change, and when the server told us about it. Its undo seconds count down from there. */
export type TReceivedBulkChange = TBulkChange & { receivedAt: number };

type TUseBulkChange = {
  change: TReceivedBulkChange | null;
  run: (issueIds: string[], input: TBulkChangeInput) => Promise<TBulkChange>;
  preview: (issueIds: string[], input: TBulkChangeInput) => Promise<TBulkPreview>;
  undo: () => Promise<void>;
  dismiss: () => void;
};

const received = (change: TBulkChange | null): TReceivedBulkChange | null =>
  change && { ...change, receivedAt: Date.now() };

export const isBulkChangeBusy = (change: TBulkChange | null): boolean => !!change && BUSY.has(change.state);

/** The person's newest change to many work items. It's the same one on every page, also after a reload. */
export const useBulkChange = (workspaceSlug: string): TUseBulkChange => {
  const { allowPermissions } = useUserPermissions();
  const { cache } = useSWRConfig();
  const canChange = allowPermissions(TEAM, EUserPermissionsLevel.WORKSPACE, workspaceSlug);
  const key = `BULK_CHANGE_${workspaceSlug}`;
  // Closed by the person, so it stays away when the page asks again
  const { data: dismissedId, mutate: setDismissedId } = useSWR<string>(`${key}_DISMISSED`, null);

  const { data, mutate } = useSWR<TReceivedBulkChange | null>(
    canChange ? key : null,
    async () => {
      const known = cache.get(key)?.data as TReceivedBulkChange | null | undefined;
      // The latest leaves out what's undone or too old to undo, so a change that's still shown is followed by its id
      return received(
        known && known.id !== dismissedId
          ? await bulkChangesService.change(workspaceSlug, known.id)
          : await bulkChangesService.latest(workspaceSlug)
      );
    },
    {
      refreshInterval: (latest) => (isBulkChangeBusy(latest ?? null) ? 1000 : 0),
      revalidateOnFocus: false,
      dedupingInterval: 500,
    }
  );

  const run = useCallback(
    async (issueIds: string[], input: TBulkChangeInput): Promise<TBulkChange> => {
      const change = await bulkChangesService.run(workspaceSlug, issueIds, input);
      await mutate(received(change), { revalidate: false });
      return change;
    },
    [mutate, workspaceSlug]
  );

  const preview = useCallback(
    (issueIds: string[], input: TBulkChangeInput): Promise<TBulkPreview> =>
      bulkChangesService.preview(workspaceSlug, issueIds, input),
    [workspaceSlug]
  );

  const undo = useCallback(async (): Promise<void> => {
    if (!data) return;
    await mutate(received(await bulkChangesService.undo(workspaceSlug, data.id)), { revalidate: false });
  }, [data, mutate, workspaceSlug]);

  const dismiss = useCallback((): void => {
    if (data) void setDismissedId(data.id, { revalidate: false });
  }, [data, setDismissedId]);

  return { change: data && data.id !== dismissedId ? data : null, run, preview, undo, dismiss };
};
