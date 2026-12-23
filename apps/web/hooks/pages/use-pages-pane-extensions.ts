/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useCallback, useMemo } from "react";
import type { RefObject } from "react";
import { useParams, useSearchParams } from "next/navigation";
import type { EditorRefApi } from "@plane/editor";
import {
  PAGE_NAVIGATION_PANE_TAB_KEYS,
  PAGE_NAVIGATION_PANE_TABS_QUERY_PARAM,
  PAGE_NAVIGATION_PANE_VERSION_QUERY_PARAM,
} from "@/components/pages/navigation-pane";
import { ClientCommentsPane } from "@/components/shared-pages/comments-pane";
import { CLIENT_COMMENTS_LINK_ID, CLIENT_COMMENTS_TAB } from "@/components/shared-pages/helper";
import { useAppRouter } from "@/hooks/use-app-router";
import { useQueryParams } from "@/hooks/use-query-params";
import { usePageShare } from "@/hooks/use-shared-pages";
import type { TPageNavigationPaneTab } from "@/components/pages/navigation-pane/tab-panels";
import type { INavigationPaneExtension } from "@/components/pages/navigation-pane";
import type { TPageInstance } from "@/store/pages/base-page";

export type TPageExtensionHookParams = {
  page: TPageInstance;
  editorRef: RefObject<EditorRefApi | null>;
};

export const usePagesPaneExtensions = (params: TPageExtensionHookParams) => {
  const router = useAppRouter();
  const { updateQueryParams } = useQueryParams();
  const searchParams = useSearchParams();
  const { workspaceSlug, projectId } = useParams();
  const { isOnTeam } = usePageShare(workspaceSlug?.toString(), projectId?.toString(), params.page.id);

  // Guests don't see what the team and a client write to each other
  const navigationPaneExtensions: INavigationPaneExtension[] = useMemo(
    () =>
      isOnTeam
        ? [{ id: "client-comments", triggerParam: CLIENT_COMMENTS_TAB, component: ClientCommentsPane, width: 360 }]
        : [],
    [isOnTeam]
  );

  // Generic navigation pane logic - hook manages feature-specific routing
  const navigationPaneQueryParam = searchParams.get(
    PAGE_NAVIGATION_PANE_TABS_QUERY_PARAM
  ) as TPageNavigationPaneTab | null;

  const isNavigationPaneOpen =
    !!navigationPaneQueryParam &&
    (PAGE_NAVIGATION_PANE_TAB_KEYS.includes(navigationPaneQueryParam) ||
      navigationPaneExtensions.some(({ triggerParam }) => triggerParam === navigationPaneQueryParam));

  const handleOpenNavigationPane = useCallback(() => {
    const updatedRoute = updateQueryParams({
      paramsToAdd: { [PAGE_NAVIGATION_PANE_TABS_QUERY_PARAM]: "outline" },
    });
    router.push(updatedRoute);
  }, [router, updateQueryParams]);

  const editorExtensionHandlers: Map<string, unknown> = useMemo(() => {
    const map: Map<string, unknown> = new Map();
    return map;
  }, []);

  const handleCloseNavigationPane = useCallback(() => {
    const updatedRoute = updateQueryParams({
      paramsToRemove: [PAGE_NAVIGATION_PANE_TABS_QUERY_PARAM, PAGE_NAVIGATION_PANE_VERSION_QUERY_PARAM],
    });
    router.push(updatedRoute);
    if (searchParams.get(PAGE_NAVIGATION_PANE_TABS_QUERY_PARAM) === CLIENT_COMMENTS_TAB)
      document.getElementById(CLIENT_COMMENTS_LINK_ID)?.focus();
  }, [router, updateQueryParams, searchParams]);

  return {
    editorExtensionHandlers,
    navigationPaneExtensions,
    handleOpenNavigationPane,
    isNavigationPaneOpen,
    handleCloseNavigationPane,
  };
};
