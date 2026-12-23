/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { sortBy } from "lodash-es";
// plane imports
import { EUserPermissions, EUserPermissionsLevel } from "@plane/constants";
// hooks
import { useMember } from "@/hooks/store/use-member";
import { useProject } from "@/hooks/store/use-project";
import { useUser, useUserPermissions } from "@/hooks/store/user";

export type TTimePerson = { id: string; name: string };
export type TTimeProject = { id: string; name: string };

/**
 * The projects and people someone can log time for. Call it in an observer.
 *
 * Their own time goes in the projects they work in. Admins of the workspace or of a project can also log it for
 * someone else, in the projects they run.
 */
export const useTimeChoices = (workspaceSlug: string, personId?: string) => {
  // store hooks
  const { data: currentUser } = useUser();
  const { allowPermissions, getProjectRoleByWorkspaceSlugAndProjectId } = useUserPermissions();
  const { joinedProjectIds, workspaceProjectIds, getProjectById } = useProject();
  const {
    getUserDetails,
    workspace: { workspaceMemberIds, getWorkspaceMemberDetails },
  } = useMember();
  // derived values
  const ownId = currentUser?.id;
  const isAdmin = allowPermissions([EUserPermissions.ADMIN], EUserPermissionsLevel.WORKSPACE, workspaceSlug);
  const getRole = (projectId: string) => Number(getProjectRoleByWorkspaceSlugAndProjectId(workspaceSlug, projectId));
  const runs = (projectId: string) => isAdmin || getRole(projectId) === EUserPermissions.ADMIN;
  const own = joinedProjectIds.filter((id) => getRole(id) >= EUserPermissions.MEMBER);
  const canChoosePerson = isAdmin || own.some(runs);
  const isForSomeoneElse = personId !== undefined && personId !== ownId;
  const projectIds = isForSomeoneElse ? (isAdmin ? (workspaceProjectIds ?? []) : own.filter(runs)) : own;

  const projects: TTimeProject[] = projectIds.flatMap((id) => {
    const project = getProjectById(id);
    return project ? [{ id, name: project.name }] : [];
  });
  const people: TTimePerson[] = canChoosePerson
    ? (workspaceMemberIds ?? []).flatMap((id) => {
        const user = getUserDetails(id);
        const role = Number(getWorkspaceMemberDetails(id)?.role);
        if (!user || role < EUserPermissions.MEMBER) return [];
        return [{ id, name: `${user.first_name} ${user.last_name}`.trim() || user.display_name }];
      })
    : [];

  return {
    ownId,
    projects: sortBy(projects, ({ name }) => name.toLowerCase()),
    /** Empty for someone who only logs their own time. */
    people: sortBy(people, ({ name }) => name.toLowerCase()),
    /** This person runs the project, so they can change what's in it for others. */
    runs,
  };
};
