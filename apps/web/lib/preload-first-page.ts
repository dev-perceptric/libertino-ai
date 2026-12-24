/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { matchRoutes } from "react-router";
import type { RouteObject } from "react-router";
import { getLastWorkspace } from "./early-requests";

type ManifestRoute = {
  id: string;
  parentId?: string;
  path?: string;
  index?: boolean;
  module: string;
  imports?: string[];
  clientMiddlewareModule?: string;
};

declare global {
  interface Window {
    /** What React Router puts on the page: every route and the files it needs. */
    __reactRouterManifest?: { routes: Record<string, ManifestRoute> };
  }
}

/** The files of the page at this address, of its layouts too. */
export const routeFiles = (routes: Record<string, ManifestRoute>, pathname: string): string[] => {
  const byParent = new Map<string, ManifestRoute[]>();
  for (const route of Object.values(routes)) {
    const siblings = byParent.get(route.parentId ?? "");
    if (siblings) siblings.push(route);
    else byParent.set(route.parentId ?? "", [route]);
  }
  const tree = (parentId: string): RouteObject[] =>
    (byParent.get(parentId) ?? []).map(({ id, path, index }) =>
      index ? { id, path, index } : { id, path, children: tree(id) }
    );
  const matches = matchRoutes(tree(""), pathname) ?? [];
  const files = matches.flatMap(({ route }) => {
    const entry = route.id ? routes[route.id] : undefined;
    if (!entry) return [];
    return [entry.module].concat(entry.imports ?? [], entry.clientMiddlewareModule ?? []);
  });
  return [...new Set(files)];
};

/** Starts the download of the first page's files, so that it runs next to the texts' and not after it. */
export const preloadFirstPage = () => {
  const routes = window.__reactRouterManifest?.routes;
  if (!routes) return;
  const { pathname, search } = window.location;
  const files = routeFiles(routes, pathname);
  // "/" sends whoever is signed in on to their workspace
  const lastWorkspace = pathname === "/" && !search.includes("next_path=") ? getLastWorkspace() : null;
  if (lastWorkspace) files.push(...routeFiles(routes, `/${lastWorkspace}`));
  for (const href of new Set(files)) {
    const link = document.createElement("link");
    link.rel = "modulepreload";
    link.href = href;
    document.head.append(link);
  }
};
