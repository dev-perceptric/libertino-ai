/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useCallback, useMemo } from "react";
import { useSearchParams } from "next/navigation";
// hooks
import { useAppRouter } from "@/hooks/use-app-router";

const TABS = ["mine", "team", "requests"] as const;

export type TTimeOffTab = (typeof TABS)[number];

type TChanges = { tab?: TTimeOffTab; ask?: "1"; request?: string };

/** What's open on the page of time off. It lives in the address, so a link or the back button gets people there. */
export const useTimeOffAddress = (workspaceSlug: string) => {
  const params = useSearchParams();
  const router = useAppRouter();
  const tab = TABS.find((name) => name === params.get("tab")) ?? "mine";

  /** The tab stays. The form and the open request only stay when they're given. */
  const getAddress = useCallback(
    (changes: TChanges = {}) => {
      const next = { tab, ...changes };
      const query = new URLSearchParams(
        Object.entries(next).filter(([key, value]) => key !== "tab" || value !== "mine")
      );
      return `/${workspaceSlug}/time-off/${query.size > 0 ? `?${query.toString()}` : ""}`;
    },
    [tab, workspaceSlug]
  );
  const close = useCallback(() => router.replace(getAddress()), [getAddress, router]);

  return useMemo(
    () => ({
      tab,
      isAsking: params.get("ask") === "1",
      requestId: params.get("request") ?? undefined,
      getAddress,
      close,
    }),
    [close, getAddress, params, tab]
  );
};
