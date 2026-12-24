/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

/** The workspace this browser was last in, so that the next visit can ask for it before the app has loaded. */
const LAST_WORKSPACE = "libertino_last_workspace";

export const getLastWorkspace = (): string | null => {
  try {
    return localStorage.getItem(LAST_WORKSPACE);
  } catch {
    return null;
  }
};

/** Without a slug, forgets it: whoever is signed out would only be refused. */
export const setLastWorkspace = (slug: string | undefined) => {
  try {
    if (slug) localStorage.setItem(LAST_WORKSPACE, slug);
    else localStorage.removeItem(LAST_WORKSPACE);
  } catch {
    // Storage is off. The app only opens a little slower.
  }
};

/** What every page asks first. */
const EVERYONE = ["/api/instances/", "/api/users/me/"];
/** What the app asks once it knows who is signed in. */
const SIGNED_IN = ["/api/users/me/profile/", "/api/users/me/settings/", "/api/users/me/workspaces/"];
/** What the frame of a workspace asks. */
const IN_WORKSPACE = [
  "/api/workspaces/:slug/workspace-members/me/",
  "/api/users/me/workspaces/:slug/project-roles/",
  "/api/workspaces/:slug/projects/",
  "/api/workspaces/:slug/members/",
  "/api/workspaces/:slug/states/",
  "/api/workspaces/:slug/sidebar-preferences/",
  "/api/workspaces/:slug/user-properties/",
];

/**
 * Runs in the page itself, before any file of the app is there. Asked one after the other, each of these answers costs
 * a trip to the server, which takes a quarter of a second from the other side of the world. The browser hands the
 * answers to the app's own requests, which have to be the same: with credentials, at the same address.
 */
export const EARLY_REQUESTS_SCRIPT = `(function(){try{
var slug=localStorage.getItem(${JSON.stringify(LAST_WORKSPACE)}),first=location.pathname.split("/")[1];
var urls=${JSON.stringify(EVERYONE)};
if(slug&&(!first||first===slug)&&!/[?&]next_path=/.test(location.search))
urls=urls.concat(${JSON.stringify(SIGNED_IN)},${JSON.stringify(IN_WORKSPACE)}.map(function(url){return url.replace(":slug",slug)}));
urls.forEach(function(url){var link=document.createElement("link");
link.rel="preload";link.as="fetch";link.crossOrigin="use-credentials";link.href=url;document.head.appendChild(link)});
}catch(e){}})()`;
