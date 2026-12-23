/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useCallback, useState } from "react";
import type { SWRResponse } from "swr";
import useSWR, { useSWRConfig } from "swr";
// plane imports
import { EUserPermissions, EUserPermissionsLevel } from "@plane/constants";
import type { TRepeatDatesParams, TRepeatRule, TRepeatRuleList } from "@plane/types";
// hooks
import { useUserPermissions } from "@/hooks/store/user";
// services
import { RepeatingWorkService } from "@/services/repeating-work.service";

const repeatingWorkService = new RepeatingWorkService();

const TEAM = [EUserPermissions.ADMIN, EUserPermissions.MEMBER];
// Everything that lists rules shares this start, so a change can refresh all of it
const RULES_KEY = "REPEAT_RULES";
/** Few at first, because the list is one part of a page. */
const FIRST_PAGE = 5;
const PAGE = 50;
/** The most rules the server sends at once. */
const MAX_PAGE = 200;

/** Every rule of a project, however many there are. */
export const loadAllRules = async (
  workspaceSlug: string,
  projectId: string,
  loaded: readonly TRepeatRule[] = []
): Promise<TRepeatRule[]> => {
  const { results, total } = await repeatingWorkService.rules(workspaceSlug, projectId, {
    limit: MAX_PAGE,
    offset: loaded.length,
  });
  const rules = [...loaded, ...results];
  return results.length && rules.length < total ? loadAllRules(workspaceSlug, projectId, rules) : rules;
};

const useIsTeam = (workspaceSlug: string, projectId: string): boolean => {
  const { allowPermissions } = useUserPermissions();
  return allowPermissions(TEAM, EUserPermissionsLevel.PROJECT, workspaceSlug, projectId);
};

/** The rule of a work item, and what it was copied from. Guests never load it. */
export const useWorkItemRepeat = (
  workspaceSlug: string,
  projectId: string,
  issueId: string
): SWRResponse<TRepeatRuleList> & { canView: boolean } => {
  const canView = useIsTeam(workspaceSlug, projectId);
  const response = useSWR(canView ? `${RULES_KEY}_ITEM_${projectId}_${issueId}` : null, () =>
    repeatingWorkService.rules(workspaceSlug, projectId, { work_item: issueId })
  );
  return { ...response, canView };
};

type TProjectRules = SWRResponse<TRepeatRuleList> & { showMore: () => void };

/** A project's rules, a few at first. */
export const useProjectRules = (workspaceSlug: string, projectId: string): TProjectRules => {
  // states
  const [pages, setPages] = useState(1);
  const canView = useIsTeam(workspaceSlug, projectId);
  const response = useSWR(
    canView ? `${RULES_KEY}_PROJECT_${projectId}_${pages}` : null,
    async () => {
      const loaded = await Promise.all(
        Array.from({ length: pages }, (_, page) =>
          repeatingWorkService.rules(
            workspaceSlug,
            projectId,
            page ? { limit: PAGE, offset: FIRST_PAGE + (page - 1) * PAGE } : { limit: FIRST_PAGE }
          )
        )
      );
      return { results: loaded.flatMap(({ results }) => results), total: loaded[0].total };
    },
    { keepPreviousData: true }
  );
  return { ...response, showMore: () => setPages((current) => current + 1) };
};

/** The next dates of a rule that isn't saved yet. The old ones stay until the new ones are there. */
export const useNextDates = (
  workspaceSlug: string,
  projectId: string,
  params: TRepeatDatesParams | undefined
): SWRResponse<string[]> =>
  useSWR(
    params ? `REPEAT_DATES_${projectId}_${JSON.stringify(params)}` : null,
    () => (params ? repeatingWorkService.dates(workspaceSlug, projectId, params) : []),
    { keepPreviousData: true, revalidateOnFocus: false, shouldRetryOnError: false }
  );

/** Reload every list of rules after one was saved, changed or stopped. */
export const useReloadRules = (): (() => Promise<unknown>) => {
  const { mutate } = useSWRConfig();
  return useCallback(() => mutate((key) => typeof key === "string" && key.startsWith(RULES_KEY)), [mutate]);
};
