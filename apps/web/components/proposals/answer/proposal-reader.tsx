/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useEffect } from "react";
import type { ReactNode } from "react";
// plane imports
import { Button } from "@makeplane/propel/components/button";
import { Icon } from "@makeplane/propel/components/icon";
import { DownloadOutline } from "@makeplane/propel/icons";
import { useTranslation } from "@plane/i18n";
import type { TProposalPage } from "@plane/types";
// services
import type { TProposalSource } from "@/services/client-portal/portal-proposal.service";
// local imports
import { useProposalPdf } from "../helper";
import { ProposalPage } from "../page/proposal-page";
import { AnswerPanel } from "./answer-panel";
import { portalProposalService } from "./helper";

// Someone who closes it right away didn't read it, and neither did a program that checks links
const READ_AFTER = 3000;

const VISIBLE = "visible";

/** Tells the team it was read, once it has been in view for a while. */
const useMarkOpened = (source: TProposalSource, isOn: boolean): void => {
  useEffect(() => {
    if (!isOn) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const stop = () => {
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", watch);
    };
    const mark = async () => {
      try {
        await portalProposalService.markOpened(source);
        stop();
      } catch {
        // They can read it all the same. It tries again when they come back to the page
      }
    };
    const watch = () => {
      clearTimeout(timer);
      if (document.visibilityState === VISIBLE) timer = setTimeout(() => void mark(), READ_AFTER);
    };
    watch();
    document.addEventListener("visibilitychange", watch);
    return stop;
  }, [source, isOn]);
};

type Props = {
  page: TProposalPage;
  source: TProposalSource;
  onAnswered: (page: TProposalPage) => void;
  onReload: () => Promise<TProposalPage | undefined>;
  /** More to do with it, next to the PDF */
  children?: ReactNode;
};

/** A proposal for its client, the same in the portal and behind the link of an email. */
export function ProposalReader({ page, source, onAnswered, onReload, children }: Props) {
  // hooks
  const { t } = useTranslation();
  const pdf = useProposalPdf(page, () => portalProposalService.pdf(source));
  // The team looking along isn't the client who opened it
  useMarkOpened(source, page.state === "sent" && page.you?.why_not !== "preview");

  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <p role="status" className="min-w-0 text-body-sm-regular break-words text-secondary">
          {page.is_newer_than_link && t("proposals.answer.newer_than_link", { version: page.version })}
        </p>
        <div className="flex flex-wrap gap-2">
          {children}
          <Button
            variant="secondary"
            size="md"
            stretch="auto"
            icon={<Icon icon={DownloadOutline} />}
            label={t("invoices.pdf.download")}
            loading={pdf.isLoading}
            onClick={() => void pdf.download()}
          />
        </div>
      </div>
      <ProposalPage
        page={page}
        actions={<AnswerPanel page={page} source={source} onAnswered={onAnswered} onReload={onReload} />}
      />
    </div>
  );
}
