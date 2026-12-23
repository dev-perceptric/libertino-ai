/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

// plane imports
import { EUserPermissions, EUserPermissionsLevel } from "@plane/constants";
// hooks
import { useUserPermissions } from "@/hooks/store/user";
// local imports
import type { TThing } from "./rule-things";

type TPlaces = {
  /** Admins make rules for every project, or for as many as they like. Everyone else for one project they run. */
  isAdmin: boolean;
  /** The projects out of these that someone can make a rule for */
  getOwn: (projects: TThing[]) => TThing[];
};

/** Where someone can make a rule work. */
export const usePlaces = (workspaceSlug: string): TPlaces => {
  const { allowPermissions } = useUserPermissions();
  const isAdmin = allowPermissions([EUserPermissions.ADMIN], EUserPermissionsLevel.WORKSPACE, workspaceSlug);
  const runsProject = ({ id }: TThing) =>
    allowPermissions([EUserPermissions.ADMIN], EUserPermissionsLevel.PROJECT, workspaceSlug, id);

  return { isAdmin, getOwn: (projects) => (isAdmin ? projects : projects.filter(runsProject)) };
};
