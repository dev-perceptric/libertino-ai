/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import useSWR from "swr";
// plane imports
import { EUserPermissions, EUserPermissionsLevel } from "@plane/constants";
// hooks
import { useUserPermissions } from "@/hooks/store/user";
import { useIsModuleOn } from "@/hooks/use-modules";
// services
import { ClientsService } from "@/services/client-portal";

const clientsService = new ClientsService();

const TEAM = [EUserPermissions.ADMIN, EUserPermissions.MEMBER];

/** The workspace's clients. Empty while Clients is turned off. */
export const useClients = (workspaceSlug: string) => {
  const { allowPermissions } = useUserPermissions();
  const isOn = useIsModuleOn(workspaceSlug, "clients");
  const canView = isOn && allowPermissions(TEAM, EUserPermissionsLevel.WORKSPACE, workspaceSlug);
  return useSWR(canView ? `CLIENTS_${workspaceSlug}` : null, () => clientsService.clients(workspaceSlug));
};

/** The client who sees what the team adds to this project. With two clients in it, nobody does. */
export const useProjectAudience = (workspaceSlug: string, projectId: string | null | undefined) => {
  const { data: clients } = useClients(workspaceSlug);
  const projectClients =
    clients?.filter((client) => projectId && !client.archived_at && client.project_ids.includes(projectId)) ?? [];
  return projectClients.length === 1 && projectClients[0]?.shares_new_work ? projectClients[0] : undefined;
};

/**
 * The client a work item is shared with, and what they said about it. Guests never load it.
 *
 * Asks with Clients turned off as well: what was shared before still is, so the team has to see it.
 */
export const useWorkItemClient = (workspaceSlug: string, projectId: string, issueId: string | undefined) => {
  const { allowPermissions } = useUserPermissions();
  const isOn = useIsModuleOn(workspaceSlug, "clients");
  const canView = allowPermissions(TEAM, EUserPermissionsLevel.PROJECT, workspaceSlug, projectId);
  return useSWR(
    canView && issueId ? `WORK_ITEM_CLIENT_${issueId}` : null,
    () => clientsService.workItem(workspaceSlug, projectId, issueId ?? ""),
    // With Clients turned off, an error only means that it isn't shared
    { shouldRetryOnError: isOn }
  );
};

/** Clients aren't workspace members, so the name of the one who sent a request comes with the request. */
export const useClientRequesterName = (workspaceSlug: string, projectId: string, issueId: string | undefined) => {
  const { data } = useWorkItemClient(workspaceSlug, projectId, issueId);
  return data?.item?.is_request ? data.item.requested_by : undefined;
};

/** The client behind each shared work item of a project. */
export const useProjectClientItems = (workspaceSlug: string, projectId: string) => {
  const { allowPermissions } = useUserPermissions();
  const isOn = useIsModuleOn(workspaceSlug, "clients");
  const canView = isOn && allowPermissions(TEAM, EUserPermissionsLevel.PROJECT, workspaceSlug, projectId);
  return useSWR(canView ? `PROJECT_CLIENT_ITEMS_${projectId}` : null, () =>
    clientsService.projectItems(workspaceSlug, projectId)
  );
};
