/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useCallback } from "react";
import useSWR from "swr";
import type { KeyedMutator } from "swr";
// plane imports
import type { TProjectClosePayload, TProjectClosing } from "@plane/types";
// hooks
import { useProject } from "@/hooks/store/use-project";
// services
import { ProjectClosingService } from "@/services/project-closing.service";

const projectClosingService = new ProjectClosingService();

type TUseProjectClosing = {
  data: TProjectClosing | undefined;
  error: unknown;
  mutate: KeyedMutator<TProjectClosing>;
  close: (payload: TProjectClosePayload) => Promise<void>;
  reopen: () => Promise<void>;
};

/** What's open in a project, and closing or opening it. Loads nothing without a project. */
export const useProjectClosing = (workspaceSlug: string, projectId: string | null): TUseProjectClosing => {
  const { setProjectArchivedAt } = useProject();
  const { data, error, mutate } = useSWR(
    projectId ? `PROJECT_CLOSING_${projectId}` : null,
    () => projectClosingService.closing(workspaceSlug, projectId ?? ""),
    // Someone may have finished work since, and a list that changes while you choose is confusing
    { revalidateOnFocus: false, revalidateIfStale: true }
  );

  const save = useCallback(
    async (closing: TProjectClosing): Promise<void> => {
      if (projectId) setProjectArchivedAt(projectId, closing.closed_at);
      await mutate(closing, { revalidate: false });
    },
    [mutate, projectId, setProjectArchivedAt]
  );

  const close = useCallback(
    async (payload: TProjectClosePayload): Promise<void> => {
      if (projectId) await save(await projectClosingService.close(workspaceSlug, projectId, payload));
    },
    [projectId, save, workspaceSlug]
  );

  const reopen = useCallback(async (): Promise<void> => {
    if (projectId) await save(await projectClosingService.reopen(workspaceSlug, projectId));
  }, [projectId, save, workspaceSlug]);

  return { data, error, mutate, close, reopen };
};
