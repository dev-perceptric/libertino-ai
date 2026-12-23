/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useCallback, useMemo } from "react";
// plane imports
import { useTranslation } from "@plane/i18n";
import type { IBaseLayoutsBaseGroup, TDeal, TDealBoard, TDealStage } from "@plane/types";
// components
import { BaseKanbanLayout } from "@/components/base-layouts/kanban/layout";
// local imports
import { CloseDropZones } from "./close-drop-zone";
import { DealCard } from "./deal-card";
import { useDealNames, useTotalsText } from "./helper";
import { StageDot } from "./move-menu";
import { loseDialog, winWizard } from "./opener";

type Props = {
  workspaceSlug: string;
  board: TDealBoard;
  stages: readonly TDealStage[];
  onMove: (deal: TDeal, stage: TDealStage) => void;
  onShowMore: () => void;
};

const hasOpenEnd = ({ kind, months, amount }: TDeal): boolean =>
  kind === "retainer" && months === null && amount !== null;

/** The open deals, a column for each stage. */
export function DealBoard(props: Props) {
  const { workspaceSlug, board, stages, onMove, onShowMore } = props;
  // hooks
  const names = useDealNames();
  const getTotalsText = useTotalsText();
  const { t } = useTranslation();
  // derived values
  const deals = useMemo(
    () => Object.fromEntries(board.columns.flatMap((column) => column.deals.map((deal) => [deal.id, deal]))),
    [board]
  );
  const dealIds = useMemo(
    () => Object.fromEntries(board.columns.map((column) => [column.stage_id, column.deals.map(({ id }) => id)])),
    [board]
  );
  const columns = board.columns.flatMap((column) => {
    const stage = stages.find(({ id }) => id === column.stage_id);
    return stage ? [{ ...column, stage }] : [];
  });
  const groups: IBaseLayoutsBaseGroup[] = columns.map(({ stage, count }) => ({
    id: stage.id,
    name: names.stage(stage),
    count,
  }));

  const handleDrop = async (dealId: string, _before: string | null, _from: string, stageId: string): Promise<void> => {
    const deal = deals[dealId];
    const stage = stages.find(({ id }) => id === stageId);
    if (deal && stage) onMove(deal, stage);
  };

  const handleWon = useCallback(
    (dealId: string) => winWizard.open({ id: dealId, name: deals[dealId]?.name ?? "" }),
    [deals]
  );
  const handleLost = useCallback(
    (dealId: string) => loseDialog.open({ id: dealId, name: deals[dealId]?.name ?? "" }),
    [deals]
  );

  const renderHeader = (stageId: string) => {
    const column = columns.find(({ stage }) => stage.id === stageId);
    if (!column) return null;
    const { stage, totals, count } = column;
    return (
      <div className="flex cursor-default flex-col gap-0.5 py-1.5">
        <h2 className="flex items-center gap-1.5 text-body-sm-medium text-primary">
          <StageDot color={stage.color} />
          <span className="min-w-0 truncate">{names.stage(stage)}</span>
          <span className="shrink-0 text-tertiary tabular-nums">{count}</span>
          <span className="ms-auto shrink-0 text-caption-md-regular text-tertiary tabular-nums">
            {t("deals.chance.of", { chance: stage.chance })}
          </span>
        </h2>
        {totals.length > 0 && (
          <p className="ps-5.5 text-body-xs-regular text-secondary tabular-nums">{getTotalsText(totals)}</p>
        )}
        {column.deals.some(hasOpenEnd) && (
          <p className="ps-5.5 text-caption-md-regular text-tertiary">{t("deals.board.open_end")}</p>
        )}
      </div>
    );
  };

  return (
    <div className="relative min-h-0 flex-1">
      <BaseKanbanLayout<TDeal>
        className="gap-3 px-page-x pt-1 pb-4"
        groupClassName="w-68 min-w-68 max-w-96 flex-1 rounded-lg"
        items={deals}
        groups={groups}
        groupedItemIds={dealIds}
        enableDragDrop
        canDrag={({ can_edit }) => can_edit}
        onDrop={handleDrop}
        loadMoreItems={onShowMore}
        renderGroupHeader={({ group }) => renderHeader(group.id)}
        renderEmptyGroup={() => (
          <p className="px-3 py-6 text-center text-body-xs-regular text-tertiary">{t("deals.board.empty_stage")}</p>
        )}
        renderItem={(deal) => (
          <DealCard
            workspaceSlug={workspaceSlug}
            deal={deal}
            stages={stages}
            onMove={(stage) => onMove(deal, stage)}
          />
        )}
      />
      <CloseDropZones onWon={handleWon} onLost={handleLost} />
    </div>
  );
}
