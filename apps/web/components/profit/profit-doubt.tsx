/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

// plane imports
import { Tooltip } from "@makeplane/propel/components/tooltip";
import { WarningTriangleOutline } from "@makeplane/propel/icons";
import { useTranslation } from "@plane/i18n";
import type { TBudget } from "@plane/types";

/** Why the profit of a budget can't be trusted yet. Undefined when nothing is missing. */
export const useProfitDoubt = () => {
  const { t } = useTranslation();
  return ({ people_without_cost: count = 0, other_costs: costs = [], currency }: TBudget) =>
    [
      costs.length > 0 &&
        t("profit.other_currency", { costs: costs.map((cost) => cost.currency).join(", "), budget: currency }),
      count > 0 && t("profit.no_cost", { count }),
    ]
      .filter(Boolean)
      .join(" ") || undefined;
};

/** A small mark next to a number, with the reason in words. */
export function ProfitDoubt({ text }: { text: string }) {
  return (
    <Tooltip label={text}>
      <button
        type="button"
        aria-label={text}
        className="inline-flex size-6 shrink-0 items-center justify-center rounded-sm text-warning-primary outline-none focus-visible:outline-2 focus-visible:outline-accent-strong focus-visible:outline-solid"
      >
        <WarningTriangleOutline aria-hidden="true" className="size-3.5" />
      </button>
    </Tooltip>
  );
}
