/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useCallback } from "react";
import { useSWRConfig } from "swr";
// plane imports
import { setToast } from "@plane/blocks/toast";
import { useTranslation } from "@plane/i18n";
// components
import { showTimeError } from "@/components/time-tracking/helper";
// local imports
import { useNumbers } from "../helper";
import type { TSaveResult } from "../use-budget-changes";

/** Saves a change to the prices, shows the list the server answers with, and says so when it didn't work. */
export const usePriceChanges = <T>(show: (data: T) => void) => {
  // hooks
  const { mutate } = useSWRConfig();
  const { read } = useNumbers();
  const { t } = useTranslation();

  const save = useCallback(
    async (request: Promise<T>): Promise<TSaveResult> => {
      try {
        show(await request);
        // New lines on a budget start with these prices
        void mutate((key) => typeof key === "string" && key.startsWith("BUDGET_PRICES_SUGGESTIONS"));
        return "saved";
      } catch (error) {
        showTimeError(t("budgets.failed"), error, t("client_portal.common.try_again"));
        return "failed";
      }
    },
    [show, mutate, t]
  );

  /** What someone typed as a price. `undefined`, with a message on screen, when it isn't one. */
  const readPrice = useCallback(
    (text: string) => {
      const price = read(text);
      if (price === undefined)
        setToast({ type: "error", title: t("budgets.failed"), message: t("budgets.line.invalid_number") });
      return price;
    },
    [read, t]
  );

  return { save, readPrice };
};
