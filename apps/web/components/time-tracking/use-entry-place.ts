/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import type { TProjectLines, TWorkItemLine } from "@plane/types";
// hooks
import { useWorkItemLine } from "@/hooks/use-budgets";
import { useWorkItemTime } from "@/hooks/use-time-tracking";
import { useProjectLines } from "@/hooks/use-time-weeks";

/** Where time goes. Without a work item it's just for the project. */
export type TEntryPlace = {
  workspaceSlug: string;
  projectId: string;
  issueId: string | null;
  /** Whose time it is. Left out: the reader's. */
  userId?: string;
};

type TChoices = Pick<TWorkItemLine, "picked_id" | "can_bill"> & {
  /** The line of the work item itself. */
  line?: TWorkItemLine["line"];
  lines: (TWorkItemLine["lines"][number] & { client_name?: string })[];
};

export type TEntryChoices = { choices: TChoices | undefined; client: string | null; hasTwoClients?: boolean };

const isForOneClient = (lines: TProjectLines["lines"]) =>
  new Set(lines.map(({ client_name }) => client_name)).size <= 1;

/** The lines time can go on in this place, and the client who pays for it. */
export const useEntryPlace = (place: TEntryPlace | undefined, date: string): TEntryChoices => {
  const { workspaceSlug = "", projectId = "", issueId = "", userId } = place ?? {};
  // Each one only loads for its own kind of place
  const { data: itemLine } = useWorkItemLine(workspaceSlug, projectId, issueId ?? "", date);
  const { data: itemTime } = useWorkItemTime(workspaceSlug, projectId, issueId ?? "");
  const { data: projectLines } = useProjectLines(workspaceSlug, issueId ? "" : projectId, date, userId);

  if (issueId) return { choices: itemLine, client: itemTime?.client_name ?? null };
  if (!projectId) return { choices: undefined, client: null };
  return {
    choices: projectLines,
    client: projectLines?.client_name ?? null,
    // Two clients pay for work in this project, so only a line says who it's for
    hasTwoClients: Boolean(projectLines && !isForOneClient(projectLines.lines)),
  };
};
