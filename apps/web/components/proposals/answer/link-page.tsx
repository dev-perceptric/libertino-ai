/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useEffect, useMemo } from "react";
import useSWR from "swr";
// plane imports
import { EmptyStateDetailed } from "@plane/blocks/empty-state";
import { InLanguage, useTranslation } from "@plane/i18n";
import type { TProposalPage, TProposalProblem } from "@plane/types";
// components
import { PortalLoadError } from "@/components/client-portal/portal/load-states";
import { usePortalAccent } from "@/components/client-portal/portal/use-portal-accent";
import { LogoSpinner } from "@/components/common/logo-spinner";
import { PageHead } from "@/components/core/page-title";
import { getIntlLocale } from "@/components/time-tracking/helper";
// services
import type { TProposalSource } from "@/services/client-portal/portal-proposal.service";
// local imports
import { NOT_FOUND, portalProposalService } from "./helper";
import { ProposalReader } from "./proposal-reader";

/** So a screen reader and the browser's own translation know what language this is */
const useRootLanguage = (language: string): void => {
  useEffect(() => {
    const root = document.documentElement;
    const before = root.lang;
    root.lang = getIntlLocale(language);
    return () => {
      root.lang = before;
    };
  }, [language]);
};

type TLinkedProps = Parameters<typeof ProposalReader>[0];

/** The proposal with everything around it. It has to be inside `InLanguage`. */
function LinkedProposal(props: TLinkedProps) {
  useRootLanguage(props.page.language);
  return (
    <>
      <PageHead title={props.page.title} />
      <ProposalReader {...props} />
    </>
  );
}

/** One proposal for whoever has its link. It works without an account, and shows nothing else of the portal. */
export function ProposalLinkPage({ slug, token }: { slug: string; token: string }) {
  // hooks
  const { t } = useTranslation();
  const source = useMemo<TProposalSource>(() => ({ slug, token }), [slug, token]);
  const { data, error, mutate } = useSWR<TProposalPage, TProposalProblem | undefined>(
    `PROPOSAL_LINK_${token}`,
    () => portalProposalService.page(source),
    {
      shouldRetryOnError: (problem) => problem?.status !== NOT_FOUND,
      // Nothing changes while someone reads it. When they answer, the server says if there's a newer one
      revalidateOnFocus: false,
      revalidateOnReconnect: false,
    }
  );
  usePortalAccent(data?.style.accent_color);

  if (error?.status === NOT_FOUND)
    return (
      <main className="flex size-full items-center justify-center px-4">
        <PageHead title={t("proposals.answer.link_missing_title")} />
        <EmptyStateDetailed
          align="center"
          assetKey="invalid-link"
          title={t("proposals.answer.link_missing_title")}
          description={t("proposals.answer.link_missing")}
        />
      </main>
    );

  const waiting = (
    <div className="flex size-full items-center justify-center">
      <PageHead title={t("proposals.proposal")} />
      {error && !data ? <PortalLoadError onRetry={() => void mutate()} /> : <LogoSpinner />}
    </div>
  );

  return (
    <main className="size-full overflow-y-auto bg-canvas px-4 py-6 sm:px-6 sm:pt-10">
      {data ? (
        // Whoever opens it can be new here, so it reads like the PDF and the email they got
        <InLanguage language={data.language} fallback={waiting}>
          <LinkedProposal
            page={data}
            source={source}
            onAnswered={(answered) => void mutate(answered, { revalidate: false })}
            onReload={() => mutate()}
          />
        </InLanguage>
      ) : (
        waiting
      )}
    </main>
  );
}
