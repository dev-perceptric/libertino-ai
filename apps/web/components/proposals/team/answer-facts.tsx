/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import type { ReactNode } from "react";
// plane imports
import { Button } from "@makeplane/propel/components/button";
import { Icon } from "@makeplane/propel/components/icon";
import { DownloadOutline } from "@makeplane/propel/icons";
import { useTranslation } from "@plane/i18n";
import type { TProposal, TProposalAnswer, TProposalReply } from "@plane/types";
// components
import { useDay } from "@/components/budgets/helper";
import { dayOf } from "@/components/time-tracking/helper";
// hooks
import { proposalService } from "@/hooks/use-proposals";
// local imports
import { useMoment, useProposalPdf } from "../helper";

const HEADINGS: Readonly<Record<TProposalReply, string>> = {
  accepted: "proposals.team.accepted_by",
  declined: "proposals.team.declined_by",
  changes: "proposals.team.changes_by",
};

function Facts({ answer }: { answer: TProposalAnswer }) {
  // hooks
  const { t } = useTranslation();
  const formatMoment = useMoment();
  const facts = [
    { key: "name", value: answer.name },
    { key: "email", value: answer.email },
    { key: "time", value: formatMoment(answer.answered_at) },
    { key: "ip", value: answer.ip_address },
    { key: "browser", value: answer.browser },
    { key: "fingerprint", value: answer.fingerprint, hint: t("proposals.team.fact_fingerprint_hint") },
  ].filter(({ value }) => value);

  return (
    <dl className="grid gap-x-6 gap-y-3 sm:grid-cols-2">
      {facts.map(({ key, value, hint }) => (
        <div key={key} className={hint ? "min-w-0 sm:col-span-2" : "min-w-0"}>
          <dt className="text-caption-md-regular text-tertiary">{t(`proposals.team.fact_${key}`)}</dt>
          <dd className="text-body-sm-regular wrap-anywhere text-primary">{value}</dd>
          {hint && <dd className="text-caption-md-regular text-tertiary">{hint}</dd>}
        </div>
      ))}
    </dl>
  );
}

type Props = { workspaceSlug: string; proposal: TProposal; children?: ReactNode };

/** What the client said, in their own words, and for a yes everything that goes on the signed copy. */
export function AnswerFacts({ workspaceSlug, proposal, children }: Props) {
  const { answer } = proposal;
  // hooks
  const { t } = useTranslation();
  const formatDay = useDay();
  const signed = useProposalPdf(proposal, (isSigned) => proposalService.pdf(workspaceSlug, proposal.id, isSigned));
  if (!answer) return null;
  const isYes = answer.answer === "accepted";
  // Of a yes that was written down, the note is ours
  const noteLabel = t(answer.recorded_by ? "proposals.team.fact_note" : "proposals.team.their_words");

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-1">
        <p className="text-body-sm-medium break-words text-primary">
          {t(HEADINGS[answer.answer], { name: answer.name, date: formatDay(dayOf(answer.answered_at)) })}
        </p>
        {answer.prices_back && (
          <p className="text-body-sm-regular text-secondary">{t("proposals.team.prices_back")}</p>
        )}
        {answer.recorded_by && (
          <p className="text-body-sm-regular text-tertiary">
            {t("proposals.team.recorded_by", { name: answer.recorded_by })}
          </p>
        )}
      </div>
      {answer.note && (
        <div className="flex flex-col gap-1">
          <p className="text-caption-md-regular text-tertiary">{noteLabel}</p>
          <p className="border-l-2 border-strong pl-3 text-body-sm-regular break-words whitespace-pre-line text-primary">
            {answer.note}
          </p>
        </div>
      )}
      {answer.file && (
        <p className="text-body-sm-regular text-secondary">
          {t("proposals.team.fact_file")}{" "}
          <a
            href={proposalService.fileUrl(workspaceSlug, proposal.id, answer.file.id)}
            target="_blank"
            rel="noopener noreferrer"
            className="rounded-xs text-accent-primary outline-none hover:underline focus-visible:ring-2 focus-visible:ring-accent-strong"
          >
            {answer.file.name}
          </a>
        </p>
      )}
      {isYes && (
        <details className="group">
          <summary className="w-fit cursor-pointer rounded-xs text-body-sm-medium text-secondary outline-none focus-visible:ring-2 focus-visible:ring-accent-strong">
            {t("proposals.team.facts")}
          </summary>
          <div className="pt-3">
            <Facts answer={answer} />
          </div>
        </details>
      )}
      <div className="flex flex-wrap gap-2 empty:hidden">
        {answer.has_signed_copy && (
          <Button
            variant="primary"
            size="md"
            stretch="auto"
            icon={<Icon icon={DownloadOutline} />}
            label={t("proposals.team.signed_pdf")}
            loading={signed.isLoading}
            onClick={() => void signed.download(true)}
          />
        )}
        {children}
      </div>
    </div>
  );
}
