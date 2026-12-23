/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { memo } from "react";
// plane imports
import { useTranslation } from "@plane/i18n";
import type { TPlanLength } from "@plane/types";
import type { TDayLoad } from "@plane/utils";
import { cn, sumLoads } from "@plane/utils";
// local imports
import { FillCells, getCellId } from "./fill-cells";
import type { TPlanText } from "./helper";
import { ACTIVE, HEADER_HEIGHT, SIX_MONTHS, STRIP_HEIGHTS } from "./helper";
import { useBalanceText } from "./person-row";

export const TEAM_ROW = "team";

type Props = {
  loads: readonly TDayLoad[];
  /** How many people are in the sum, when it isn't everyone. */
  count: number | null;
  span: TPlanLength;
  text: TPlanText;
  active?: number;
  activeLabel?: string;
};

export const getTeamHeight = (span: TPlanLength): number =>
  Math.max(STRIP_HEIGHTS[span], STRIP_HEIGHTS[SIX_MONTHS]) + 1;

/** Everyone's hours together, always in sight below the days. */
export const TeamRow = memo(function TeamRow(props: Props) {
  const { loads, count, span, text, active, activeLabel } = props;
  // hooks
  const { t } = useTranslation();
  const getBalanceText = useBalanceText();
  // derived values
  const name = count === null ? t("planning.team") : t("planning.team_some", { count });
  // Free hours of one person make up for too many of another, so it says what all of them have left
  const balance = getBalanceText([sumLoads(loads)]);

  return (
    <div
      role="row"
      aria-rowindex={2}
      data-row={TEAM_ROW}
      className="sticky z-10 flex border-b border-strong bg-surface-1"
      style={{ top: HEADER_HEIGHT, height: getTeamHeight(span) }}
    >
      <div
        id={getCellId(TEAM_ROW, -1)}
        role="rowheader"
        aria-colindex={1}
        aria-label={active === -1 ? activeLabel : `${name}, ${balance}`}
        className={cn(
          "sticky left-0 z-[2] flex w-(--name) shrink-0 flex-col justify-center border-r border-subtle bg-surface-1 px-3",
          active === -1 && ACTIVE
        )}
      >
        <span className="truncate text-body-xs-semibold text-primary">{name}</span>
        <span className="truncate text-caption-sm-regular text-tertiary">{balance}</span>
      </div>
      <div role="presentation" data-track className="flex flex-col justify-end">
        <FillCells
          rowKey={TEAM_ROW}
          loads={loads}
          hasRoom
          span={span}
          text={text}
          active={active}
          activeLabel={activeLabel}
        />
      </div>
    </div>
  );
});
