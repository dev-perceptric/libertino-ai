/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useCallback } from "react";
import useSWR from "swr";
// plane imports
import type { TProposal, TProposalProblem, TProposalRecipient } from "@plane/types";
// hooks
import { useCanSeeDeals, useReloadDeals } from "@/hooks/use-deals";
import { usePagedList } from "@/hooks/use-paged-list";
// services
import { ProposalService } from "@/services/proposal.service";

export const proposalService = new ProposalService();

// Shares its start with the deals, so proposals follow when a deal changes
const PROPOSALS_KEY = "DEALS_PROPOSALS";
const PAGE_SIZE = 50;
const NOT_FOUND = 404;
const POLL_WHILE_MAILING_MS = 3000;
/** After this, an email that isn't out yet needs a look. */
const MAILING_TAKES_MS = 10 * 60_000;

const getKey = (proposalId: string): string => `${PROPOSALS_KEY}_ONE_${proposalId}`;

/** Their email should be out by now, and isn't. Someone can be added long after the first ones. */
export const isMailLate = ({ added_at, emailed_at }: TProposalRecipient): boolean =>
  !emailed_at && Date.now() - new Date(added_at).getTime() > MAILING_TAKES_MS;

const isMailing = (proposal: TProposal | undefined): boolean =>
  Boolean(proposal?.state === "sent" && proposal.recipients.some((one) => !one.emailed_at && !isMailLate(one)));

/** All versions of a proposal for one deal, the newest first. */
export const useDealProposals = (workspaceSlug: string, dealId: string) => {
  const canSee = useCanSeeDeals(workspaceSlug);
  return useSWR(canSee ? `${PROPOSALS_KEY}_OF_${dealId}` : null, () => proposalService.ofDeal(workspaceSlug, dealId));
};

/** The newest version for each deal of a client. */
export const useClientProposals = (workspaceSlug: string, clientId: string) =>
  usePagedList(
    useCanSeeDeals(workspaceSlug) ? `${PROPOSALS_KEY}_CLIENT_${clientId}` : null,
    (offset, limit) => proposalService.ofClient(workspaceSlug, clientId, { offset, limit }),
    { pageSize: PAGE_SIZE }
  );

/**
 * One version. `show` puts the answer of a change on the page, and reloads everything that shows deals.
 * `isStill` is for someone who's writing: nothing loads again by itself.
 */
export const useProposal = (workspaceSlug: string, proposalId: string | undefined, isStill = false) => {
  const canSee = useCanSeeDeals(workspaceSlug);
  const reload = useReloadDeals();
  const key = proposalId ? getKey(proposalId) : undefined;
  const proposal = useSWR<TProposal, TProposalProblem>(
    canSee && key ? key : null,
    () => proposalService.proposal(workspaceSlug, proposalId ?? ""),
    {
      shouldRetryOnError: (error) => error?.status !== NOT_FOUND,
      refreshInterval: (latest) => (isMailing(latest) ? POLL_WHILE_MAILING_MS : 0),
      revalidateOnFocus: !isStill,
    }
  );
  const { mutate } = proposal;

  const show = useCallback(
    (data: TProposal): void => {
      void mutate(data, { revalidate: false });
      void reload(key);
    },
    [mutate, reload, key]
  );

  return { ...proposal, canSee, show, isMissing: proposal.error?.status === NOT_FOUND };
};
