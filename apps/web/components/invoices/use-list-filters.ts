/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useSearchParams } from "next/navigation";
// plane imports
import type { TInvoiceAge } from "@plane/types";
// components
import { today } from "@/components/time-tracking/helper";
import { AGES } from "@/components/who-owes/ages-bar";
import type { TPeriod } from "@/components/who-owes/periods";
import { getDays, isPeriod } from "@/components/who-owes/periods";
// hooks
import { useAppRouter } from "@/hooks/use-app-router";
// services
import type { TInvoiceFilters } from "@/services/invoice.service";

export const LIST_TABS = ["all", "drafts", "open", "overdue", "paid"] as const;
export type TListTab = (typeof LIST_TABS)[number];
export type TInvoiceTab = TListTab | "ready";

const STATES: Record<TListTab, string> = {
  all: "",
  drafts: "draft,scheduled",
  open: "open",
  overdue: "overdue",
  paid: "paid",
};

type TParam = "tab" | "client" | "period" | "from" | "to" | "age" | "search";

/** The filters of the invoice list. They live in the address, so a link shows the same list. */
export const useListFilters = (workspaceSlug: string) => {
  // router
  const router = useAppRouter();
  const params = useSearchParams();
  // derived values
  const asked = params.get("tab");
  const tab: TInvoiceTab = asked === "ready" ? asked : (LIST_TABS.find((value) => value === asked) ?? "all");
  const askedPeriod = params.get("period");
  const period: TPeriod = isPeriod(askedPeriod) ? askedPeriod : "all";
  const age: TInvoiceAge | undefined = AGES.find((value) => value === params.get("age"));
  const read = (name: TParam) => params.get(name) ?? "";
  const days = period === "own" ? { from: read("from"), to: read("to") } : getDays(period, today());
  const shared = { client: read("client"), search: read("search"), from: days?.from ?? "", to: days?.to ?? "" };
  const filters: TInvoiceFilters = { ...shared, state: tab === "ready" ? "" : STATES[tab], age: age ?? "" };

  /** Empty text takes a filter off. */
  const change = (values: Partial<Record<TParam, string>>) => {
    const next = new URLSearchParams(params.toString());
    for (const [name, value] of Object.entries(values)) {
      if (value) next.set(name, value);
      else next.delete(name);
    }
    const query = next.toString();
    router.replace(`/${workspaceSlug}/invoices/${query ? `?${query}` : ""}`);
  };

  return {
    tab,
    period,
    age,
    filters,
    /** What the totals look at too: everything but the state and how late it is */
    shared,
    hasPeriod: period !== "all",
    isFiltered: Boolean(shared.client || shared.search || period !== "all" || age),
    change,
    clear: () => change({ client: "", period: "", from: "", to: "", age: "", search: "" }),
  };
};
