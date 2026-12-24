/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useCallback } from "react";
import useSWR, { useSWRConfig } from "swr";
// plane imports
import { EUserPermissions, EUserPermissionsLevel } from "@plane/constants";
import type { TContactQuery } from "@plane/types";
// helpers
import { loadRows } from "@/helpers/load-rows.helper";
// hooks
import { useUserPermissions } from "@/hooks/store/user";
import { useIsModuleOn } from "@/hooks/use-modules";
// services
import { ContactService } from "@/services/contact.service";

const contactService = new ContactService();

const TEAM = [EUserPermissions.ADMIN, EUserPermissions.MEMBER];
const CONTACTS_KEY = "CONTACTS";
/** A client's page shows the same people. */
const FOLLOWS_CONTACTS = [CONTACTS_KEY, "CLIENTS", "TIMELINE", "DEALS"];

/** The first `count` people that match. */
export const useContacts = (workspaceSlug: string, query: TContactQuery, count: number, isNeeded = true) => {
  const { allowPermissions } = useUserPermissions();
  const isOn = useIsModuleOn(workspaceSlug, "clients");
  const canView = isOn && allowPermissions(TEAM, EUserPermissionsLevel.WORKSPACE, workspaceSlug);
  const contacts = useSWR(
    canView && isNeeded ? `${CONTACTS_KEY}_${workspaceSlug}_${JSON.stringify(query)}_${count}` : null,
    async () => {
      const answers: boolean[] = [];
      const rows = await loadRows(count, async (limit, offset) => {
        const page = await contactService.contacts(workspaceSlug, { ...query, limit, offset });
        answers.push(page.can_add);
        return page;
      });
      return { ...rows, can_add: answers.includes(true) };
    },
    { keepPreviousData: true }
  );
  return { ...contacts, canView };
};

/** The one a link points to. */
export const useContact = (workspaceSlug: string, contactId: string | undefined, onError: (error: unknown) => void) => {
  const { allowPermissions } = useUserPermissions();
  const canView = allowPermissions(TEAM, EUserPermissionsLevel.WORKSPACE, workspaceSlug);
  return useSWR(
    // On its own, or it would load again while the page is still open on one that was just deleted
    canView && contactId ? `LINKED_CONTACT_${contactId}` : null,
    () => contactService.contact(workspaceSlug, contactId ?? ""),
    { shouldRetryOnError: false, onError }
  );
};

/** Reload every list of people after one of them changed. */
export const useReloadContacts = () => {
  const { mutate } = useSWRConfig();
  return useCallback(
    () => mutate((key) => typeof key === "string" && FOLLOWS_CONTACTS.some((start) => key.startsWith(`${start}_`))),
    [mutate]
  );
};
