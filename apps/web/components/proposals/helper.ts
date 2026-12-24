/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useCallback, useState } from "react";
// plane imports
import { setToast } from "@plane/blocks/toast";
import { useTranslation } from "@plane/i18n";
import type { TProposal, TProposalContact, TProposalMissingCode, TProposalProblem, TProposalRow } from "@plane/types";
import { copyUrlToClipboard } from "@plane/utils";
// components
import { useMoney } from "@/components/budgets/helper";
import { getIntlLocale } from "@/components/time-tracking/helper";
// helpers
import { saveFile } from "@/helpers/save-file.helper";
// hooks
import { useAppRouter } from "@/hooks/use-app-router";
import { useReloadDeals } from "@/hooks/use-deals";
import { proposalService } from "@/hooks/use-proposals";

/** "12 months" */
export const useMonths = (): ((count: number) => string) => {
  const { currentLocale } = useTranslation();
  return useCallback(
    (count) =>
      new Intl.NumberFormat(getIntlLocale(currentLocale), {
        style: "unit",
        unit: "month",
        unitDisplay: "long",
      }).format(count),
    [currentLocale]
  );
};

/** "Cleo Park and Ben Ode" */
export const useNames = (): ((people: Pick<TProposalContact, "name" | "email">[]) => string) => {
  const { currentLocale } = useTranslation();
  return useCallback(
    (people) =>
      new Intl.ListFormat(getIntlLocale(currentLocale), { type: "conjunction" }).format(
        people.map(({ name, email }) => name || email)
      ),
    [currentLocale]
  );
};

/** A day with its time, such as "Dec 23, 4:32 PM". */
export const useMoment = (): ((moment: string) => string) => {
  const { currentLocale } = useTranslation();
  return useCallback(
    (moment) =>
      new Intl.DateTimeFormat(getIntlLocale(currentLocale), {
        day: "numeric",
        month: "short",
        hour: "numeric",
        minute: "2-digit",
      }).format(new Date(moment)),
    [currentLocale]
  );
};

/** What it comes to, for a month when it's a retainer. */
export const useProposalTotal = (): ((row: Pick<TProposalRow, "currency" | "per">, total: string | null) => string) => {
  const { t } = useTranslation();
  const formatMoney = useMoney();
  return useCallback(
    ({ currency, per }, total) => {
      if (total === null) return t("proposals.team.nothing_priced");
      const amount = formatMoney(total, currency);
      return per ? t("proposals.page.a_month", { amount }) : amount;
    },
    [t, formatMoney]
  );
};

/** What the server said about something that didn't work, in a toast. */
export const useProposalProblem = (): ((problem: unknown, title?: string) => void) => {
  const { t } = useTranslation();
  return useCallback(
    (problem, title) => {
      const { error } = (problem ?? {}) as TProposalProblem;
      setToast({
        type: "error",
        title: title ?? t("proposals.team.not_done"),
        message: error ?? t("client_portal.common.try_again"),
      });
    },
    [t]
  );
};

/** Puts the link on the clipboard, and says so. */
export const useCopyLink = (): ((url: string) => Promise<void>) => {
  const { t } = useTranslation();
  const showProblem = useProposalProblem();
  return useCallback(
    async (url) => {
      try {
        await copyUrlToClipboard(url);
        setToast({ type: "success", title: t("proposals.send.copied") });
      } catch (problem) {
        showProblem(problem);
      }
    },
    [t, showProblem]
  );
};

type TDownload = { isLoading: boolean; download: (isSigned?: boolean) => Promise<void> };

/** Gets the PDF and saves it. A client reads this too, so what went wrong is in their language. */
export const useProposalPdf = (
  { number, version }: Pick<TProposalRow, "number" | "version">,
  load: (isSigned: boolean) => Promise<Blob>
): TDownload => {
  // states
  const [isLoading, setIsLoading] = useState(false);
  // hooks
  const { t } = useTranslation();
  const showProblem = useProposalProblem();

  const download = async (isSigned = false): Promise<void> => {
    setIsLoading(true);
    try {
      saveFile(await load(isSigned), `${number}-v${version}.pdf`);
    } catch {
      showProblem(undefined, t("invoices.pdf.failed"));
    }
    setIsLoading(false);
  };

  return { isLoading, download };
};

/** Makes the first draft or the next version, and goes there. */
export const useNewVersion = (workspaceSlug: string, dealId: string) => {
  // states
  const [isMaking, setIsMaking] = useState(false);
  // hooks
  const router = useAppRouter();
  const reload = useReloadDeals();
  const showProblem = useProposalProblem();
  const { t } = useTranslation();

  const make = async (): Promise<void> => {
    setIsMaking(true);
    try {
      const { id } = await proposalService.create(workspaceSlug, dealId);
      router.push(getProposalPath(workspaceSlug, dealId, id));
    } catch (problem) {
      showProblem(problem, t("proposals.team.new_failed"));
    }
    setIsMaking(false);
    void reload();
  };

  return { isMaking, make };
};

/** The button that opens the guide for sending. The focus goes back to it. */
export const SEND_ID = "proposal-send";

export const getProposalPath = (workspaceSlug: string, dealId: string, proposalId: string): string =>
  `/${workspaceSlug}/deals/${dealId}/proposals/${proposalId}/`;

/** The deal with its proposals in view. */
export const getDealProposalsPath = (workspaceSlug: string, dealId: string): string =>
  `/${workspaceSlug}/deals/${dealId}/?tab=proposal`;

/** Where people of a client are added, and allowed to approve. */
export const getPeoplePath = (workspaceSlug: string, clientId: string): string =>
  `/${workspaceSlug}/clients/${clientId}/?tab=people`;

/** Where to fix what a draft is missing. */
export const getMissingLinks = (
  workspaceSlug: string,
  deal: { id: string; client: { id: string; can_open: boolean } } | undefined
): Partial<Record<TProposalMissingCode, string>> => {
  if (!deal) return {};
  const services = `/${workspaceSlug}/deals/${deal.id}/?tab=services`;
  return {
    price: services,
    line_price: services,
    plan: services,
    deal_closed: services,
    ...(deal.client.can_open && {
      contact: getPeoplePath(workspaceSlug, deal.client.id),
      approver: getPeoplePath(workspaceSlug, deal.client.id),
      client_archived: `/${workspaceSlug}/clients/${deal.client.id}/`,
    }),
  };
};

/** The number and the version, the way it's on the paper. Drafts only have a version. */
export const useVersionName = (): ((row: Pick<TProposal, "number" | "version">) => string) => {
  const { t } = useTranslation();
  return useCallback(
    ({ number, version }) =>
      number ? t("proposals.page.version", { number, version }) : t("proposals.team.version", { version }),
    [t]
  );
};
