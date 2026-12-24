/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useRef, useState } from "react";
import { observer } from "mobx-react";
import Link from "next/link";
// plane imports
import { Button } from "@makeplane/propel/components/button";
import { EmptyStateCompact } from "@plane/blocks/empty-state";
import { Loader } from "@plane/blocks/skeleton";
import { useTranslation } from "@plane/i18n";
import type { TDealDetail, TProposal, TProposalRow } from "@plane/types";
// components
import { useDay } from "@/components/budgets/helper";
import { LoadErrorRow } from "@/components/common/load-error-row";
import { dayOf } from "@/components/time-tracking/helper";
// hooks
import { keepFocus } from "@/hooks/keep-focus";
import { useAppRouter } from "@/hooks/use-app-router";
import { useDealProposals, useProposal } from "@/hooks/use-proposals";
// local imports
import { MissingList } from "../editor/editor-side";
import {
  SEND_ID,
  getMissingLinks,
  getPeoplePath,
  getProposalPath,
  useNewVersion,
  useProposalTotal,
  useVersionName,
} from "../helper";
import { SendWizard } from "./send-wizard";
import { CardHead, SentProposal } from "./sent-proposal";
import { ProposalStateBadge } from "./state-badge";

/** Two grey rows, for a list that's on its way. */
function RowsLoader() {
  return (
    <Loader className="flex flex-col gap-3">
      <Loader.Item height="56px" width="100%" />
      <Loader.Item height="56px" width="100%" />
    </Loader>
  );
}

type TDraftProps = { workspaceSlug: string; deal: TDealDetail; draft: TProposal; onSend: () => void };

function DraftCard({ workspaceSlug, deal, draft, onSend }: TDraftProps) {
  // refs
  const missingRef = useRef<HTMLParagraphElement>(null);
  // hooks
  const router = useAppRouter();
  const { t } = useTranslation();
  // derived values
  const { missing, version } = draft;
  const path = getProposalPath(workspaceSlug, deal.id, draft.id);

  const handleSend = (): void => {
    if (missing.length) missingRef.current?.focus();
    else onSend();
  };

  return (
    <section
      aria-label={t("proposals.team.draft", { version })}
      className="flex flex-col gap-4 rounded-lg border border-subtle bg-surface-1 p-4 sm:p-5"
    >
      <CardHead workspaceSlug={workspaceSlug} proposal={draft} title={t("proposals.team.draft", { version })} />
      {draft.can_edit && (
        <>
          {missing.length > 0 && (
            <div className="flex flex-col gap-2 rounded-md bg-layer-1 px-3 py-2.5">
              <p
                ref={missingRef}
                tabIndex={-1}
                className="w-fit rounded-xs text-body-sm-medium text-primary outline-none focus:ring-2 focus:ring-accent-strong"
              >
                {t("proposals.editor.missing_count", { count: missing.length })}
              </p>
              <MissingList missing={missing} links={{ ...getMissingLinks(workspaceSlug, deal), title: path }} />
            </div>
          )}
          <div className="flex flex-wrap gap-2">
            <Button
              variant="primary"
              size="md"
              stretch="auto"
              label={t("proposals.team.continue")}
              onClick={() => router.push(path)}
            />
            <Button
              id={SEND_ID}
              variant="secondary"
              size="md"
              stretch="auto"
              label={t("proposals.editor.send")}
              onClick={handleSend}
            />
          </div>
        </>
      )}
    </section>
  );
}

function OlderVersions({
  workspaceSlug,
  dealId,
  rows,
}: {
  workspaceSlug: string;
  dealId: string;
  rows: TProposalRow[];
}) {
  // hooks
  const { t } = useTranslation();
  const formatDay = useDay();
  const formatTotal = useProposalTotal();
  const getVersionName = useVersionName();
  if (!rows.length) return null;

  return (
    <section className="flex flex-col gap-2">
      <h3 className="text-body-sm-semibold text-primary">{t("proposals.team.older")}</h3>
      <ul className="flex flex-col divide-y divide-subtle rounded-lg border border-subtle">
        {rows.map((row) => (
          <li key={row.id}>
            <Link
              href={getProposalPath(workspaceSlug, dealId, row.id)}
              className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 px-4 py-3 -outline-offset-2 outline-none hover:bg-layer-transparent-hover focus-visible:outline-2 focus-visible:outline-accent-strong focus-visible:outline-solid"
            >
              <span className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
                <span className="text-body-sm-medium text-primary">{getVersionName(row)}</span>
                <ProposalStateBadge state={row.state} />
              </span>
              <span className="text-body-sm-regular text-tertiary tabular-nums">
                {[row.sent_at && formatDay(dayOf(row.sent_at), true), formatTotal(row, row.total)]
                  .filter(Boolean)
                  .join(" · ")}
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** Every version of the proposal for a deal: the draft, the one that's out, and the ones before it. */
export const DealProposals = observer(function DealProposals(props: { workspaceSlug: string; deal: TDealDetail }) {
  const { workspaceSlug, deal } = props;
  // states
  const [sending, setSending] = useState<string | undefined>();
  const [isSending, setIsSending] = useState(false);
  // refs
  const listRef = useRef<HTMLDivElement>(null);
  // hooks
  const { data: list, error, mutate } = useDealProposals(workspaceSlug, deal.id);
  // derived values
  const [newest, second] = list?.versions ?? [];
  const draftRow = newest?.state === "draft" ? newest : undefined;
  // A client can still be reading the last version while someone writes the next one
  const sentRow = draftRow ? second : newest;
  // hooks that need the list
  const draft = useProposal(workspaceSlug, draftRow?.id);
  const sent = useProposal(workspaceSlug, sentRow?.id);
  const newVersion = useNewVersion(workspaceSlug, deal.id);
  const { t } = useTranslation();
  const failed = [draft, sent].find((one) => one.error && !one.data);

  const loadError = (onRetry: () => void) => <LoadErrorRow title={t("proposals.team.load_failed")} onRetry={onRetry} />;

  if (!list) return error ? loadError(() => void mutate()) : <RowsLoader />;

  const isOpen = deal.state === "open";
  const canMake = list.can_edit && isOpen && !deal.start_job;
  if (!list.versions.length)
    return (
      <EmptyStateCompact
        assetKey="proposal"
        title={t("proposals.team.empty_title")}
        description={t(canMake ? "proposals.team.empty_text" : "proposals.team.empty_reading")}
        actions={
          canMake
            ? [
                {
                  label: t("proposals.team.new"),
                  variant: "primary",
                  loading: newVersion.isMaking,
                  onClick: () => void newVersion.make(),
                },
              ]
            : undefined
        }
        rootClassName="py-8"
      />
    );

  return (
    <div ref={listRef} tabIndex={-1} className="flex max-w-3xl flex-col gap-6 outline-none">
      {failed && loadError(() => void failed.mutate())}
      {!failed && ((draftRow && !draft.data) || (sentRow && !sent.data)) && <RowsLoader />}
      {draftRow && draft.data && (
        <DraftCard
          workspaceSlug={workspaceSlug}
          deal={deal}
          draft={draft.data}
          onSend={() => {
            setSending(draftRow.id);
            setIsSending(true);
          }}
        />
      )}
      {sentRow && sent.data && (
        <SentProposal
          key={sentRow.id}
          workspaceSlug={workspaceSlug}
          proposal={sent.data}
          canMakeNew={canMake && !list.has_draft}
          show={sent.show}
        />
      )}
      <OlderVersions
        workspaceSlug={workspaceSlug}
        dealId={deal.id}
        rows={list.versions.filter(({ id }) => id !== draftRow?.id && id !== sentRow?.id)}
      />
      {/* Out here, because the draft it sends is gone from the page before its last screen */}
      {sending && (
        <SendWizard
          // The card of what was sent has the bare id, and two of the same next to each other leave copies on the page
          key={`send-${sending}`}
          workspaceSlug={workspaceSlug}
          proposalId={sending}
          peoplePath={deal.client.can_open ? getPeoplePath(workspaceSlug, deal.client.id) : undefined}
          isOpen={isSending}
          onClose={() => setIsSending(false)}
          onDone={() => setIsSending(false)}
          // The draft with the button is gone once it's sent
          onClosed={() => keepFocus(() => document.getElementById(SEND_ID) ?? listRef.current)}
        />
      )}
    </div>
  );
});
