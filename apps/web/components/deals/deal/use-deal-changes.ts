/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useState } from "react";
// plane imports
import { useTranslation } from "@plane/i18n";
import type { TDealDetail, TDealError, TDealPayload } from "@plane/types";
// components
import { showTimeError } from "@/components/time-tracking/helper";
// services
import type { TAnswerError } from "@/services/answers.service";
import { DealService } from "@/services/deal.service";

const dealService = new DealService();

export type TDealChanges = {
  isBusy: boolean;
  /** Answers with whether it worked. The reason is on screen when it didn't. */
  run: (request: () => Promise<TDealDetail>) => Promise<boolean>;
  save: (data: Partial<TDealPayload>) => Promise<boolean>;
};

/** Saves changes to one deal and shows the deal the server answers with. */
export const useDealChanges = (
  workspaceSlug: string,
  dealId: string,
  show: (deal: TDealDetail) => void
): TDealChanges => {
  // states
  const [isBusy, setIsBusy] = useState(false);
  // hooks
  const { t } = useTranslation();

  const run = async (request: () => Promise<TDealDetail>): Promise<boolean> => {
    setIsBusy(true);
    try {
      show(await request());
      return true;
    } catch (error) {
      // Someone else was first, so this is how it is now
      const { deal } = error as TAnswerError & TDealError;
      if (deal) show(deal);
      showTimeError(t("deals.not_saved"), error, t("client_portal.common.try_again"));
      return false;
    } finally {
      setIsBusy(false);
    }
  };

  return { isBusy, run, save: (data) => run(() => dealService.update(workspaceSlug, dealId, data)) };
};
