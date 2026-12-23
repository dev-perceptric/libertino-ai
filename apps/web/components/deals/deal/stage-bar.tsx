/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { observer } from "mobx-react";
// plane imports
import { Button } from "@makeplane/propel/components/button";
import { SelectField } from "@makeplane/propel/components/select-field";
import { useTranslation } from "@plane/i18n";
import type { TDealDetail, TDealStage } from "@plane/types";
import { cn } from "@plane/utils";
// components
import { useDay } from "@/components/budgets/helper";
// local imports
import { isOpenStage, useDealNames } from "../helper";
import { StageDot } from "../move-menu";

type Props = {
  deal: TDealDetail;
  stages: readonly TDealStage[];
  canMove: boolean;
  onMove: (stage: TDealStage) => void;
  onReopen: () => void;
};

/** Where the deal stands. A click on another stage moves it there. */
export const StageBar = observer(function StageBar(props: Props) {
  const { deal, stages, canMove, onMove, onReopen } = props;
  // hooks
  const names = useDealNames();
  const formatDay = useDay();
  const { t } = useTranslation();
  // derived values
  const open = stages.filter(isOpenStage);
  const current = stages.find(({ id }) => id === deal.stage_id);

  const moveTo = (id: string | null): void => {
    const stage = open.find((one) => one.id === id);
    if (stage && stage.id !== deal.stage_id) onMove(stage);
  };

  if (deal.state !== "open") {
    const date = formatDay((deal.closed_at ?? deal.opened_on).slice(0, 10));
    const reason = deal.lost_reason && names.reason(deal.lost_reason);
    const isWon = deal.state === "won";
    const lostText = reason ? t("deals.closed.lost_why", { date, reason }) : t("deals.closed.lost", { date });
    return (
      <div className="flex flex-wrap items-center gap-3 rounded-lg border border-subtle bg-layer-1 px-4 py-3">
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="flex items-center gap-2 text-body-sm-medium text-primary">
            {current && <StageDot color={current.color} />}
            {isWon ? t("deals.closed.won", { date }) : lostText}
          </span>
          {deal.lost_note && (
            <span className="ps-6 text-body-xs-regular break-words whitespace-pre-wrap text-secondary">
              {deal.lost_note}
            </span>
          )}
        </span>
        {deal.can_reopen && canMove && (
          <Button variant="secondary" size="md" stretch="auto" label={t("deals.reopen.action")} onClick={onReopen} />
        )}
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-1.5">
      <ol className="flex gap-1 max-sm:hidden" aria-label={t("deals.stage_bar")}>
        {open.map((stage) => {
          const isCurrent = stage.id === deal.stage_id;
          return (
            <li key={stage.id} className="min-w-0 flex-1">
              <button
                type="button"
                aria-current={isCurrent ? "step" : undefined}
                disabled={!canMove && !isCurrent}
                title={names.stage(stage)}
                onClick={() => moveTo(stage.id)}
                className={cn(
                  "flex h-9 w-full min-w-0 items-center gap-2 rounded-md border px-3 text-body-xs-medium",
                  isCurrent
                    ? "border-strong bg-layer-2 text-primary"
                    : "border-subtle text-tertiary enabled:hover:bg-layer-transparent-hover enabled:hover:text-secondary"
                )}
              >
                <StageDot color={stage.color} />
                <span className="truncate">{names.stage(stage)}</span>
                {isCurrent && (
                  <span className="ms-auto shrink-0 text-caption-md-regular text-tertiary">
                    {t("deals.days", { count: deal.days_in_stage })}
                  </span>
                )}
              </button>
            </li>
          );
        })}
      </ol>
      <div className="sm:hidden">
        <SelectField
          size="lg"
          label={t("deals.filters.stage")}
          hint={t("deals.days", { count: deal.days_in_stage })}
          options={open.map((stage) => ({ value: stage.id, label: names.stage(stage) }))}
          value={deal.stage_id}
          disabled={!canMove}
          onValueChange={moveTo}
        />
      </div>
    </div>
  );
});
