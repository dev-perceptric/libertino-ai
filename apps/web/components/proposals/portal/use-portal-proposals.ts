/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useCallback } from "react";
import useSWR, { useSWRConfig } from "swr";
// plane imports
import type { TPortalProposalRow } from "@plane/types";
// components
import { usePortal } from "@/components/client-portal/portal/context";
// hooks
import { usePagedList } from "@/hooks/use-paged-list";
// local imports
import { portalProposalService } from "../answer/helper";

/** Accepted ones are kept with the documents. */
const SECTION = "documents";
const AGREEMENTS_PER_PAGE = 20;
// More than anyone has open at once
const MOST_OPEN = 50;

const getOpenKey = (slug: string, preview?: string) => `PORTAL_PROPOSALS_OPEN_${slug}_${preview ?? ""}`;

/**
 * The proposals that wait for this client, and the `others`: they ended, or a colleague has to answer. A preview shows
 * them as someone who can answer.
 */
export const useOpenProposals = () => {
  // hooks
  const { slug, preview } = usePortal();
  const { data, error, mutate } = useSWR(getOpenKey(slug, preview), () =>
    portalProposalService.proposals(slug, { offset: 0, limit: MOST_OPEN, state: "sent", preview })
  );
  const isWaiting = (row: TPortalProposalRow): boolean => row.can_answer || Boolean(preview && row.state === "sent");
  return {
    waiting: data?.results.filter(isWaiting),
    others: data?.results.filter((row) => !isWaiting(row)),
    error,
    reload: mutate,
  };
};

/** What was agreed, the newest first. Nothing is asked when there's nothing yet. */
export const useAgreements = () => {
  // hooks
  const { slug, portal, preview } = usePortal();
  const hasSome = portal.sections.includes(SECTION);
  const paged = usePagedList<TPortalProposalRow>(
    hasSome ? `PORTAL_AGREEMENTS_${slug}_${preview ?? ""}` : null,
    (offset, limit) => portalProposalService.proposals(slug, { offset, limit, state: "accepted", preview }),
    { pageSize: AGREEMENTS_PER_PAGE }
  );
  return { ...paged, isLoading: hasSome && !paged.list && !paged.error };
};

/** After an answer nothing waits anymore, and the first yes adds Documents to the menu. */
export const useReloadPortalProposals = (): (() => Promise<unknown>) => {
  // hooks
  const { slug, preview } = usePortal();
  const { mutate } = useSWRConfig();
  return useCallback(
    () =>
      Promise.allSettled([
        // Emptied, so Home doesn't show it for a moment when they go back
        mutate(getOpenKey(slug, preview), undefined, { revalidate: false }),
        mutate(`PORTAL_${slug}_${preview ?? ""}`),
      ]),
    [mutate, slug, preview]
  );
};
