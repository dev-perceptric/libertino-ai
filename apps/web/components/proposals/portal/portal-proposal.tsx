/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useMemo } from "react";
import Link from "next/link";
import useSWR from "swr";
// plane imports
import { AnchorButton } from "@makeplane/propel/components/anchor-button";
import { Button } from "@makeplane/propel/components/button";
import { Icon } from "@makeplane/propel/components/icon";
import { DownloadOutline, HomeOutline } from "@makeplane/propel/icons";
import { EmptyStateCompact } from "@plane/blocks/empty-state";
import { useTranslation } from "@plane/i18n";
import type { TProposalPage, TProposalProblem } from "@plane/types";
// components
import { usePortal } from "@/components/client-portal/portal/context";
import { PortalHeader } from "@/components/client-portal/portal/header";
import { PortalListLoader, PortalLoadError } from "@/components/client-portal/portal/load-states";
import { PageHead } from "@/components/core/page-title";
// services
import type { TProposalSource } from "@/services/client-portal/portal-proposal.service";
// local imports
import { NOT_FOUND, portalProposalService } from "../answer/helper";
import { ProposalReader } from "../answer/proposal-reader";
import { useProposalPdf } from "../helper";
import { useReloadPortalProposals } from "./use-portal-proposals";

function SignedButton({ page, source }: { page: TProposalPage; source: TProposalSource }) {
  // hooks
  const { t } = useTranslation();
  const pdf = useProposalPdf(page, (isSigned) => portalProposalService.pdf(source, isSigned));
  return (
    <Button
      variant="primary"
      size="md"
      stretch="auto"
      icon={<Icon icon={DownloadOutline} />}
      label={t("proposals.portal.signed_pdf")}
      loading={pdf.isLoading}
      onClick={() => void pdf.download(true)}
    />
  );
}

/** One proposal in the portal. */
export function PortalProposal({ proposalId }: { proposalId: string }) {
  // hooks
  const { slug, portal, preview, getPath } = usePortal();
  const reloadLists = useReloadPortalProposals();
  const { t } = useTranslation();
  const source = useMemo<TProposalSource>(() => ({ slug, proposalId, preview }), [slug, proposalId, preview]);
  const { data, error, mutate } = useSWR<TProposalPage, TProposalProblem | undefined>(
    `PORTAL_PROPOSAL_${proposalId}_${preview ?? ""}`,
    () => portalProposalService.page(source),
    {
      shouldRetryOnError: (problem) => problem?.status !== NOT_FOUND,
      // Nothing changes while someone reads it. When they answer, the server says if there's a newer one
      revalidateOnFocus: false,
      revalidateOnReconnect: false,
    }
  );
  // derived values
  const isGone = error?.status === NOT_FOUND;
  const page = isGone ? undefined : data;

  const renderContent = () => {
    if (isGone)
      return (
        <EmptyStateCompact
          assetKey="page"
          title={t("proposals.portal.missing_title")}
          description={t("proposals.portal.missing_text")}
          customButton={
            <div className="flex justify-center">
              <AnchorButton
                variant="secondary"
                size="md"
                label={t("proposals.portal.missing_action")}
                render={<Link href={getPath()} />}
              />
            </div>
          }
          rootClassName="py-10"
        />
      );
    if (page)
      return (
        <ProposalReader
          page={page}
          source={source}
          onAnswered={(answered) => {
            void mutate(answered, { revalidate: false });
            void reloadLists();
          }}
          onReload={() => mutate()}
        >
          {page.state === "accepted" && <SignedButton page={page} source={source} />}
        </ProposalReader>
      );
    return error ? <PortalLoadError onRetry={() => void mutate()} /> : <PortalListLoader />;
  };

  return (
    <>
      <PageHead title={page?.title || `${portal.name} - ${t("proposals.proposal")}`} />
      <PortalHeader
        icon={<HomeOutline className="size-4 text-tertiary" />}
        label={t("client_portal.home.title")}
        href={getPath()}
        current={page ? page.title : t("proposals.proposal")}
      />
      <div className="min-h-0 flex-1 overflow-y-auto bg-canvas px-page-x py-6">{renderContent()}</div>
    </>
  );
}
