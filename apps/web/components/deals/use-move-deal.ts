/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useCallback, useState } from "react";
import { useSWRConfig } from "swr";
// plane imports
import { useTranslation } from "@plane/i18n";
import type { TDeal, TDealBoard, TDealBoardColumn, TDealStage } from "@plane/types";
// components
import { showTimeError } from "@/components/time-tracking/helper";
// hooks
import { DEAL_BOARD_KEY, useReloadDeals } from "@/hooks/use-deals";
// services
import { DealService } from "@/services/deal.service";
// local imports
import { useDealNames } from "./helper";

const dealService = new DealService();

/** The board with the deal in its new column. The totals wait for the server, because it does all the sums. */
const moveOnBoard = (board: TDealBoard, deal: TDeal, stageId: string): TDealBoard => {
  const change = (column: TDealBoardColumn): TDealBoardColumn => {
    if (column.stage_id === stageId)
      return {
        ...column,
        count: column.count + 1,
        deals: [{ ...deal, stage_id: stageId, days_in_stage: 0 }, ...column.deals.filter(({ id }) => id !== deal.id)],
      };
    if (column.stage_id === deal.stage_id)
      return { ...column, count: column.count - 1, deals: column.deals.filter(({ id }) => id !== deal.id) };
    return column;
  };
  return { ...board, columns: board.columns.map(change) };
};

type TMoveDeal = {
  move: (deal: TDeal, stage: TDealStage) => Promise<void>;
  /** For screen readers, after each move */
  announcement: string;
};

/** Moves a deal to another open stage. The board shows it at once, and puts it back when it isn't allowed. */
export const useMoveDeal = (workspaceSlug: string): TMoveDeal => {
  const [announcement, setAnnouncement] = useState("");
  // hooks
  const { mutate } = useSWRConfig();
  const reload = useReloadDeals();
  const names = useDealNames();
  const { t } = useTranslation();

  const move = useCallback(
    async (deal: TDeal, stage: TDealStage): Promise<void> => {
      setAnnouncement("");
      void mutate(
        (key) => typeof key === "string" && key.startsWith(DEAL_BOARD_KEY),
        (board: TDealBoard | undefined) => board && moveOnBoard(board, deal, stage.id),
        { revalidate: false }
      );
      try {
        await dealService.move(workspaceSlug, deal.id, stage.id);
        setAnnouncement(t("deals.move.done", { stage: names.stage(stage) }));
      } catch (error) {
        showTimeError(t("deals.move.failed", { deal: deal.name }), error, t("client_portal.common.try_again"));
      }
      // Puts it back after a refusal, and brings the new totals otherwise
      void reload();
    },
    [mutate, reload, names, t, workspaceSlug]
  );

  return { move, announcement };
};
