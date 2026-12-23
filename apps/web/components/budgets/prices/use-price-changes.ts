/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useCallback } from "react";
import { useSWRConfig } from "swr";
// plane imports
import { useTranslation } from "@plane/i18n";
// components
import { showTimeError } from "@/components/time-tracking/helper";
// local imports
import { useNumbers } from "../helper";
import { useRepricing } from "../repricing-dialog";
import type { TSaveResult } from "../use-budget-changes";

/** Saves a change to the prices, shows the list the server answers with, and says so when it didn't work. */
export const usePriceChanges = <T>(show: (data: T) => void) => {
  // hooks
  const { mutate } = useSWRConfig();
  const { read } = useNumbers();
  const { t } = useTranslation();
  const { send, question } = useRepricing();

  /** The request can run a second time, after someone saw what it does to hours that were worked already. */
  const save = useCallback(
    async (request: (isConfirmed: boolean) => Promise<T>): Promise<TSaveResult> => {
      try {
        const answer = await send(request);
        if (!answer) return "dropped";
        show(answer.data);
        // New lines on a budget start with these prices
        void mutate((key) => typeof key === "string" && key.startsWith("BUDGET_PRICES_SUGGESTIONS"));
        return "saved";
      } catch (error) {
        showTimeError(t("budgets.failed"), error, t("client_portal.common.try_again"));
        return "failed";
      }
    },
    [send, show, mutate, t]
  );

  /** What's wrong with a price someone typed, in words. */
  const checkPrice = useCallback(
    (text: string) => (read(text) === undefined ? t("budgets.line.invalid_number") : undefined),
    [read, t]
  );

  return { save, read, checkPrice, question };
};
