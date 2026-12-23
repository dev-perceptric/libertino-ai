/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import type { ReactNode } from "react";
// plane imports
import { useTranslation } from "@plane/i18n";
import type { TInvoice, TInvoiceProblem } from "@plane/types";
// components
import type { TSaveResult } from "@/components/budgets/use-budget-changes";
// hooks
import { useInvoiceChanges } from "@/hooks/use-invoices";
// local imports
import { useOverAgreed } from "./use-over-agreed";

export type TDraftResult = TSaveResult | { error: string };

export type TDraft = {
  workspaceSlug: string;
  invoice: TInvoice;
  /**
   * Saves one change. When it bills more than was agreed, it asks first and sends it again with `isConfirmed`.
   * `dropped` means they'd rather not.
   */
  save: (change: (version: number, isConfirmed: boolean) => Promise<TInvoice>) => Promise<TDraftResult>;
  /** Has to be on the page */
  dialog: ReactNode;
};

/** Changes to a draft, with the reason when one isn't saved. */
export const useDraft = (workspaceSlug: string, invoice: TInvoice, show: (invoice: TInvoice) => void): TDraft => {
  // hooks
  const run = useInvoiceChanges(invoice, show);
  const { ask, dialog } = useOverAgreed();
  const { t } = useTranslation();

  const getResult = (problem: TInvoiceProblem | undefined): TDraftResult => {
    if (!problem) return "saved";
    if (problem.code === "changed") return { error: t("invoices.changed_by_other") };
    return { error: problem.error ?? t("client_portal.common.try_again") };
  };

  return {
    workspaceSlug,
    invoice,
    save: async (change) => {
      const { problem } = await run((version) => change(version, false));
      if (problem?.code !== "over_agreed") return getResult(problem);
      if (!(await ask(problem, invoice.currency))) return "dropped";
      return getResult((await run((version) => change(version, true))).problem);
    },
    dialog,
  };
};

export const getError = (result: TDraftResult): string | undefined =>
  typeof result === "object" ? result.error : undefined;
