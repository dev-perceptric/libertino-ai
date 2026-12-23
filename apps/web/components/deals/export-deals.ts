/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

// plane imports
import type { TDeal, TDealFilters, TDealSort, TDealStage } from "@plane/types";
// components
import { today } from "@/components/time-tracking/helper";
// helpers
import { downloadCsv } from "@/helpers/csv.helper";
// services
import { DealService } from "@/services/deal.service";
// local imports
import type { useDealNames } from "./helper";

const dealService = new DealService();

/** The most the server sends at once */
const PAGE = 100;

const loadAll = async (
  workspaceSlug: string,
  question: TDealFilters & { sort?: TDealSort },
  found: readonly TDeal[] = []
): Promise<readonly TDeal[]> => {
  const { results, total } = await dealService.deals(workspaceSlug, { ...question, limit: PAGE, offset: found.length });
  const all = [...found, ...results];
  return results.length && all.length < total ? loadAll(workspaceSlug, question, all) : all;
};

type TOptions = {
  workspaceSlug: string;
  filters: TDealFilters;
  sort: TDealSort | undefined;
  stages: readonly TDealStage[];
  names: ReturnType<typeof useDealNames>;
  t: (key: string) => string;
};

const toNumber = (amount: string | null): number | string => (amount === null ? "" : Number(amount));

/** Every deal that matches, also the ones that aren't on the page yet. */
export const exportDeals = async (options: TOptions): Promise<void> => {
  const { workspaceSlug, filters, sort, stages, names, t } = options;
  const deals = await loadAll(workspaceSlug, { ...filters, sort });
  const getStageName = (deal: TDeal): string => {
    const stage = stages.find(({ id }) => id === deal.stage_id);
    return stage ? names.stage(stage) : "";
  };
  downloadCsv<TDeal>(
    `${workspaceSlug}-deals-${today()}`,
    [
      { label: t("deals.columns.name"), value: ({ name }) => name },
      { label: t("deals.columns.client"), value: ({ client }) => client.name },
      { label: t("deals.filters.stage"), value: getStageName },
      { label: t("budgets.list.currency"), value: ({ currency }) => currency },
      { label: t("deals.columns.value"), value: ({ amount }) => toNumber(amount) },
      { label: t("deals.export.kind"), value: ({ kind }) => t(`deals.export.${kind}`) },
      { label: t("deals.export.months"), value: ({ months }) => months ?? "" },
      { label: t("deals.export.total"), value: ({ total }) => toNumber(total) },
      { label: t("deals.export.chance"), value: ({ chance }) => chance },
      { label: t("deals.columns.owner"), value: ({ owner }) => owner?.name ?? "" },
      { label: t("deals.columns.next_step"), value: ({ next_step }) => next_step?.text ?? "" },
      { label: t("deals.export.step_due"), value: ({ next_step }) => next_step?.due_on ?? "" },
      { label: t("deals.columns.expected_close"), value: ({ expected_close }) => expected_close ?? "" },
      { label: t("deals.columns.days"), value: ({ days_in_stage }) => days_in_stage },
    ],
    [...deals]
  );
};
