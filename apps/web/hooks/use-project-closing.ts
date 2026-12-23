/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useCallback } from "react";
import useSWR, { useSWRConfig } from "swr";
import type { KeyedMutator } from "swr";
// plane imports
import type { TProjectClosePayload, TProjectClosing } from "@plane/types";
// hooks
import { useProject } from "@/hooks/store/use-project";
// services
import { ProjectClosingService } from "@/services/project-closing.service";

const projectClosingService = new ProjectClosingService();

const closingKey = (projectId: string): string => `PROJECT_CLOSING_${projectId}`;

type TUseProjectClosing = {
  data: TProjectClosing | undefined;
  error: unknown;
  mutate: KeyedMutator<TProjectClosing>;
  /** The project stays in the lists of this page until `setProjectArchivedAt` is called with the answer. */
  close: (payload: TProjectClosePayload) => Promise<TProjectClosing | undefined>;
  reopen: () => Promise<void>;
};

/** What's open in a project, and closing or opening it. Loads nothing without a project. */
export const useProjectClosing = (workspaceSlug: string, projectId: string | null): TUseProjectClosing => {
  const { setProjectArchivedAt } = useProject();
  const { mutate: mutateKeys } = useSWRConfig();
  const { data, error, mutate } = useSWR(
    projectId ? closingKey(projectId) : null,
    () => projectClosingService.closing(workspaceSlug, projectId ?? ""),
    // Someone may have finished work since, and a list that changes while you choose is confusing
    { revalidateOnFocus: false, revalidateIfStale: true }
  );

  const close = useCallback(
    async (payload: TProjectClosePayload): Promise<TProjectClosing | undefined> => {
      if (!projectId) return undefined;
      const closing = await projectClosingService.close(workspaceSlug, projectId, payload);
      await mutate(closing, { revalidate: false });
      return closing;
    },
    [mutate, projectId, workspaceSlug]
  );

  const reopen = useCallback(async (): Promise<void> => {
    if (!projectId) return;
    const closing = await projectClosingService.reopen(workspaceSlug, projectId);
    await mutate(closing, { revalidate: false });
    setProjectArchivedAt(projectId, null);
    // States, cycles and the rest were empty while it was closed
    void mutateKeys(
      (key) => typeof key === "string" && key.toLowerCase().includes(projectId) && key !== closingKey(projectId)
    );
  }, [mutate, mutateKeys, projectId, setProjectArchivedAt, workspaceSlug]);

  return { data, error, mutate, close, reopen };
};
