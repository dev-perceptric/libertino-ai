/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import Link from "next/link";
// plane imports
import { Button } from "@makeplane/propel/components/button";
import { Icon } from "@makeplane/propel/components/icon";
import { DownloadOutline } from "@makeplane/propel/icons";
import { useTranslation } from "@plane/i18n";
import type { TPortalProposalRow } from "@plane/types";
// components
import { useDay } from "@/components/budgets/helper";
import { usePortal } from "@/components/client-portal/portal/context";
import { PortalListLoader } from "@/components/client-portal/portal/load-states";
import { LoadErrorRow } from "@/components/common/load-error-row";
import { dayOf } from "@/components/time-tracking/helper";
// local imports
import { portalProposalService } from "../answer/helper";
import { useProposalPdf, useProposalTotal } from "../helper";
import { useAgreements } from "./use-portal-proposals";

const DAY = 24 * 60 * 60 * 1000;
/** How long Home says what happens after a yes */
const NOTICE_FOR = 14 * DAY;

const getAnsweredAt = ({ answered_at: at }: TPortalProposalRow): number => (at ? new Date(at).getTime() : 0);

/** For two weeks after a yes, Home says what happens next. The ones before it are with the documents. */
export function AcceptedNotice() {
  // hooks
  const { getPath } = usePortal();
  const { list } = useAgreements();
  const { t } = useTranslation();
  if (!list?.results.length) return null;
  // derived values
  const newest = list.results.reduce((latest, row) => (getAnsweredAt(row) > getAnsweredAt(latest) ? row : latest));
  if (Date.now() - getAnsweredAt(newest) >= NOTICE_FOR) return null;
  const { id, title, owner_name: owner } = newest;

  return (
    <div className="flex flex-col gap-0.5 rounded-lg border border-subtle bg-layer-1 px-4 py-3">
      <Link
        href={getPath(`proposals/${id}`)}
        className="self-start rounded-xs text-body-sm-medium break-words text-primary outline-none hover:underline focus-visible:ring-2 focus-visible:ring-accent-strong"
      >
        {t("proposals.portal.accepted", { title })}
      </Link>
      <span className="text-body-sm-regular break-words text-secondary">
        {owner ? t("proposals.portal.accepted_text", { owner }) : t("proposals.portal.accepted_text_nobody")}
      </span>
    </div>
  );
}

function AgreementRow({ agreement }: { agreement: TPortalProposalRow }) {
  // hooks
  const { slug, portal, preview, getPath } = usePortal();
  const pdf = useProposalPdf(agreement, (isSigned) =>
    portalProposalService.pdf({ slug, proposalId: agreement.id, preview }, isSigned)
  );
  const formatTotal = useProposalTotal();
  const formatDay = useDay();
  const { t } = useTranslation();
  // derived values
  const details = [
    agreement.answered_at && t("proposals.portal.accepted_on", { date: formatDay(dayOf(agreement.answered_at)) }),
    portal.companies.length > 1 && agreement.client_name,
    agreement.total !== null && formatTotal(agreement, agreement.total),
  ];

  return (
    <li className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 px-4 py-3">
      <span className="flex min-w-0 flex-col gap-0.5">
        <Link
          href={getPath(`proposals/${agreement.id}`)}
          className="self-start rounded-xs text-body-sm-medium break-words text-primary outline-none hover:underline focus-visible:ring-2 focus-visible:ring-accent-strong"
        >
          {agreement.title}
        </Link>
        <span className="text-caption-md-regular break-words text-tertiary">{details.filter(Boolean).join(" · ")}</span>
      </span>
      <Button
        variant="secondary"
        size="sm"
        stretch="auto"
        icon={<Icon icon={DownloadOutline} />}
        label={t("proposals.portal.signed_pdf")}
        aria-label={`${t("proposals.portal.signed_pdf")}: ${agreement.title}`}
        loading={pdf.isLoading}
        onClick={() => void pdf.download(true)}
      />
    </li>
  );
}

/** What was agreed, above the shared pages. */
export function Agreements({ agreements }: { agreements: ReturnType<typeof useAgreements> }) {
  const { list, error, isLoading, isLoadingMore, loadMore, reload } = agreements;
  // hooks
  const { t } = useTranslation();

  if (isLoading) return <PortalListLoader />;
  if (error && !list) return <LoadErrorRow title={t("proposals.portal.agreements_failed")} onRetry={reload} />;
  if (!list?.results.length) return null;

  return (
    <section className="flex flex-col items-start gap-3">
      <h2 className="text-body-sm-semibold text-tertiary">{t("proposals.portal.agreements")}</h2>
      <ul className="flex w-full flex-col divide-y divide-subtle overflow-hidden rounded-lg border border-subtle">
        {list.results.map((agreement) => (
          <AgreementRow key={agreement.id} agreement={agreement} />
        ))}
      </ul>
      {list.results.length < list.total && (
        <Button
          variant="secondary"
          size="md"
          stretch="auto"
          label={t("proposals.portal.more")}
          loading={isLoadingMore}
          onClick={loadMore}
        />
      )}
    </section>
  );
}
