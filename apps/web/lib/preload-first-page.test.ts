/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

// Run it with: pnpm --filter=@plane/i18n exec tsx --tsconfig ../../apps/web/tsconfig.json --test ../../apps/web/lib/preload-first-page.test.ts

import assert from "node:assert/strict";
import { test } from "node:test";
import { routeFiles } from "./preload-first-page";

const ROUTES = {
  root: { id: "root", path: "", module: "/root.js", imports: ["/shared.js"] },
  layout: { id: "layout", parentId: "root", module: "/layout.js", imports: ["/shared.js", "/store.js"] },
  home: { id: "home", parentId: "layout", index: true, module: "/home.js" },
  workspace: {
    id: "workspace",
    parentId: "layout",
    path: ":workspaceSlug",
    module: "/workspace.js",
    clientMiddlewareModule: "/guard.js",
  },
  deals: { id: "deals", parentId: "workspace", path: "deals", module: "/deals.js", imports: ["/store.js"] },
  invoices: { id: "invoices", parentId: "workspace", path: "invoices", module: "/invoices.js" },
};

test("lists the page with its layouts, each file once", () => {
  assert.deepEqual(routeFiles(ROUTES, "/northside/deals"), [
    "/root.js",
    "/shared.js",
    "/layout.js",
    "/store.js",
    "/workspace.js",
    "/guard.js",
    "/deals.js",
  ]);
});

test("finds the page at the address itself", () => {
  assert.ok(routeFiles(ROUTES, "/").includes("/home.js"));
});

test("lists nothing for an address without a page", () => {
  assert.deepEqual(routeFiles(ROUTES, "/northside/deals/none"), []);
});
