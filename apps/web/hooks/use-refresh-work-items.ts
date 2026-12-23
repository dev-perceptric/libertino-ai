/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useCallback, useContext } from "react";
import { useParams } from "next/navigation";
// plane imports
import type { TIssue, TIssueParams } from "@plane/types";
import { EIssuesStoreType } from "@plane/types";
// lib
import { StoreContext } from "@/lib/store-context";
// services
import { IssueService } from "@/services/issue";
import { UserService } from "@/services/user.service";
import { WorkspaceService } from "@/services/workspace.service";
// store
import type { IIssueRootStore } from "@/store/issue/root.store";
import { MAX_BULK_ITEMS } from "@/store/multiple_select.store";

const issueService = new IssueService();
const userService = new UserService();
const workspaceService = new WorkspaceService();

type TFilterParams = Partial<Record<TIssueParams, string | boolean>>;
type TRouteIds = Readonly<Record<string, string | undefined>>;

type TWorkItemList = {
  refresh: (store: IIssueRootStore, slug: string, ids: TRouteIds) => Promise<unknown>;
  /** What the list is filtered by now. */
  filters: (store: IIssueRootStore, ids: TRouteIds) => TFilterParams | undefined;
  load: (slug: string, ids: TRouteIds, filters: TFilterParams) => Promise<{ results: unknown }>;
};

const FIRST_ITEMS = { canGroup: false, perPageCount: MAX_BULK_ITEMS } as const;

const PROFILE_FILTERS: Readonly<Record<string, TIssueParams>> = {
  assigned: "assignees",
  created: "created_by",
  subscribed: "subscriber",
};

const loadFromProject: TWorkItemList["load"] = (slug, { projectId = "" }, filters) =>
  issueService.getIssues(slug, projectId, filters);

/** Every kind of list keeps its work items and its filters in a store of its own. */
const LISTS: Partial<Record<EIssuesStoreType, TWorkItemList>> = {
  [EIssuesStoreType.PROJECT]: {
    refresh: (store, slug, { projectId = "" }) =>
      store.projectIssues.fetchIssuesWithExistingPagination(slug, projectId, "mutation"),
    filters: (store, { projectId = "" }) =>
      store.projectIssuesFilter.getFilterParams(FIRST_ITEMS, projectId, undefined, undefined, undefined),
    load: loadFromProject,
  },
  [EIssuesStoreType.CYCLE]: {
    refresh: (store, slug, { projectId = "", cycleId = "" }) =>
      store.cycleIssues.fetchIssuesWithExistingPagination(slug, projectId, "mutation", cycleId),
    filters: (store, { cycleId = "" }) =>
      store.cycleIssuesFilter.getFilterParams(FIRST_ITEMS, cycleId, undefined, undefined, undefined),
    load: loadFromProject,
  },
  [EIssuesStoreType.MODULE]: {
    refresh: (store, slug, { projectId = "", moduleId = "" }) =>
      store.moduleIssues.fetchIssuesWithExistingPagination(slug, projectId, "mutation", moduleId),
    filters: (store, { moduleId = "" }) =>
      store.moduleIssuesFilter.getFilterParams(FIRST_ITEMS, moduleId, undefined, undefined, undefined),
    load: loadFromProject,
  },
  [EIssuesStoreType.PROJECT_VIEW]: {
    refresh: (store, slug, { projectId = "", viewId = "" }) =>
      store.projectViewIssues.fetchIssuesWithExistingPagination(slug, projectId, viewId, "mutation"),
    filters: (store, { viewId = "" }) =>
      store.projectViewIssuesFilter.getFilterParams(FIRST_ITEMS, viewId, undefined, undefined, undefined),
    load: loadFromProject,
  },
  [EIssuesStoreType.GLOBAL]: {
    refresh: (store, slug, { globalViewId = "" }) =>
      store.workspaceIssues.fetchIssuesWithExistingPagination(slug, globalViewId, "mutation"),
    filters: (store, { globalViewId = "" }) =>
      store.workspaceIssuesFilter.getFilterParams(FIRST_ITEMS, globalViewId, undefined, undefined, undefined),
    load: (slug, _ids, filters) => workspaceService.getViewIssues(slug, filters),
  },
  [EIssuesStoreType.PROFILE]: {
    refresh: (store, slug, { userId = "" }) =>
      store.profileIssues.fetchIssuesWithExistingPagination(slug, userId, "mutation"),
    filters: (store, { userId = "", profileViewId = "" }) => {
      const filter = PROFILE_FILTERS[profileViewId];
      return {
        ...store.profileIssuesFilter.getFilterParams(FIRST_ITEMS, userId, undefined, undefined, undefined),
        ...(filter && { [filter]: userId }),
      };
    },
    load: (slug, { userId = "" }, filters) => userService.getUserProfileIssues(slug, userId, filters),
  },
};

const useListContext = (): { store: IIssueRootStore; slug: string; ids: TRouteIds } => {
  const store = useContext(StoreContext);
  const params = useParams();
  return { store: store.issue, slug: params.workspaceSlug?.toString() ?? "", ids: params as TRouteIds };
};

/** Loads the first page of a list again, with the filters it has. */
export const useRefreshWorkItems = (storeType: EIssuesStoreType): (() => Promise<void>) => {
  const { store, slug, ids } = useListContext();
  return useCallback(async (): Promise<void> => {
    await LISTS[storeType]?.refresh(store, slug, ids);
  }, [ids, slug, store, storeType]);
};

/** Loads everything that matches a list's filters, also what hasn't been scrolled to. Up to 1,000. */
export const useMatchingWorkItems = (storeType: EIssuesStoreType): (() => Promise<TIssue[]>) => {
  const { store, slug, ids } = useListContext();
  return useCallback(async (): Promise<TIssue[]> => {
    const list = LISTS[storeType];
    if (!list) return [];
    const { group_by: _groupBy, sub_group_by: _subGroupBy, ...filters } = list.filters(store, ids) ?? {};
    const { results } = await list.load(slug, ids, filters);
    // Without groups the answer is a plain list
    const issues = (Array.isArray(results) ? results : []) as TIssue[];
    store.issues.addIssue(issues);
    return issues;
  }, [ids, slug, store, storeType]);
};
