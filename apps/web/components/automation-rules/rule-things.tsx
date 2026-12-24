/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { createContext, useContext } from "react";
import useSWR from "swr";
// plane imports
import { EUserPermissions } from "@plane/constants";
import type { TRuleNames } from "@plane/types";
// components
import { useDealNames } from "@/components/deals/helper";
// hooks
import { useLabel } from "@/hooks/store/use-label";
import { useMember } from "@/hooks/store/use-member";
import { useModule } from "@/hooks/store/use-module";
import { useProject } from "@/hooks/store/use-project";
import { useProjectState } from "@/hooks/store/use-project-state";
import { useClients } from "@/hooks/use-clients";
import { useDealStages } from "@/hooks/use-deals";
// local imports
import { useRuleWriter } from "./sentence";
import type { TNameOf, TRuleWriter } from "./sentence";

export type TThing = { id: string; name: string };

export type TRuleThings = {
  workspaceSlug: string;
  /** The one project the rule is for */
  projectId?: string;
  /** What there is to pick from. A kind nobody knows has nothing. */
  getThings: (kind: string) => TThing[];
  nameOf: TNameOf;
  writer: TRuleWriter;
};

const RuleThingsContext = createContext<TRuleThings | undefined>(undefined);

export const RuleThingsProvider = RuleThingsContext.Provider;

/** What a rule can point to, and what those things are called. */
export const useRuleThings = (): TRuleThings => {
  const things = useContext(RuleThingsContext);
  if (!things) throw new Error("useRuleThings needs a RuleThingsProvider around it");
  return things;
};

/**
 * Collects what a rule can point to. Use it in an observer. `names` is what the server called the ids in the rule.
 * A module that brings its own kind of record adds a line to `getters`.
 */
export const useRuleThingsValue = (
  workspaceSlug: string,
  names: TRuleNames | undefined,
  projectId?: string
): TRuleThings => {
  // store hooks
  const { joinedProjectIds, getProjectById } = useProject();
  const { getProjectStates, fetchProjectStates } = useProjectState();
  const { getProjectLabels, fetchProjectLabels } = useLabel();
  const { getProjectModuleIds, getModuleById, fetchModules } = useModule();
  const {
    getUserDetails,
    workspace: { getWorkspaceMemberIds, getWorkspaceMemberDetails },
  } = useMember();
  const { data: clients } = useClients(workspaceSlug);
  const { data: dealStages } = useDealStages(workspaceSlug);
  const dealNames = useDealNames();

  useSWR(
    projectId ? `AUTOMATION_RULE_THINGS_${workspaceSlug}_${projectId}` : null,
    () =>
      Promise.all([
        fetchProjectStates(workspaceSlug, projectId ?? ""),
        fetchProjectLabels(workspaceSlug, projectId ?? ""),
        fetchModules(workspaceSlug, projectId ?? ""),
      ]),
    { revalidateOnFocus: false }
  );

  const isOnTeam = (userId: string) => {
    const member = getWorkspaceMemberDetails(userId);
    return Boolean(member) && Number(member?.role) >= EUserPermissions.MEMBER && !getUserDetails(userId)?.is_bot;
  };

  /** The same name the server uses in messages and in what happened. */
  const getPersonName = (userId: string) => {
    const user = getUserDetails(userId);
    return [user?.first_name, user?.last_name].filter(Boolean).join(" ") || (user?.display_name ?? "");
  };

  const getters: Record<string, () => TThing[]> = {
    project: () => joinedProjectIds.map((id) => ({ id, name: getProjectById(id)?.name ?? "" })),
    client: () => (clients ?? []).map(({ id, name }) => ({ id, name })),
    person: () =>
      getWorkspaceMemberIds(workspaceSlug)
        .filter(isOnTeam)
        .map((id) => ({ id, name: getPersonName(id) })),
    state: () => (getProjectStates(projectId) ?? []).map(({ id, name }) => ({ id, name })),
    stage: () => (dealStages?.stages ?? []).map((stage) => ({ id: stage.id, name: dealNames.stage(stage) })),
    label: () => (getProjectLabels(projectId) ?? []).map(({ id, name }) => ({ id, name })),
    module: () =>
      (getProjectModuleIds(projectId ?? "") ?? []).map((id) => ({ id, name: getModuleById(id)?.name ?? "" })),
  };

  const getThings = (kind: string) => getters[kind]?.() ?? [];
  const nameOf = (id: string) =>
    names?.[id] ??
    Object.keys(getters)
      .flatMap(getThings)
      .find((thing) => thing.id === id)?.name;
  const writer = useRuleWriter(nameOf);

  return { workspaceSlug, projectId, getThings, nameOf, writer };
};
