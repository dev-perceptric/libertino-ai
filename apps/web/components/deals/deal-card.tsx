/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import Link from "next/link";
// plane imports
import { Avatar } from "@makeplane/propel/components/avatar";
import { useTranslation } from "@plane/i18n";
import type { TDeal, TDealStage } from "@plane/types";
import { cn, getFileURL } from "@plane/utils";
// local imports
import { LateText, NextStepText } from "./deal-facts";
import { useShortDay, useValueTexts } from "./helper";
import { MoveMenu } from "./move-menu";

type Props = {
  workspaceSlug: string;
  deal: TDeal;
  stages: readonly TDealStage[];
  onMove: (stage: TDealStage) => void;
};

/** Where the menu of a card is, for the board that gives it the focus back */
export const getMenuId = (dealId: string): string => `deal-menu-${dealId}`;

/** A deal on the board. The whole card opens it, and the menu lies on top. */
export function DealCard(props: Props) {
  const { workspaceSlug, deal, stages, onMove } = props;
  // hooks
  const valueTexts = useValueTexts();
  const formatDay = useShortDay();
  const { t } = useTranslation();
  // derived values
  const value = valueTexts.short(deal);

  return (
    <article
      className={cn(
        "relative flex flex-col gap-2 rounded-lg border border-subtle bg-layer-2 p-3 transition-colors",
        "hover:border-strong has-[a:focus-visible]:ring-2 has-[a:focus-visible]:ring-accent-strong",
        deal.can_edit && "cursor-grab active:cursor-grabbing"
      )}
    >
      <div className="flex items-start justify-between gap-2">
        <div className="flex min-w-0 flex-col">
          <Link
            href={`/${workspaceSlug}/deals/${deal.id}/`}
            // Otherwise the browser drags the link instead of the card
            draggable={false}
            className="line-clamp-2 text-body-sm-medium break-words text-primary outline-none after:absolute after:inset-0"
          >
            {deal.name}
          </Link>
          <span className="truncate text-caption-md-regular text-tertiary">{deal.client.name}</span>
        </div>
        {deal.can_edit && (
          <span id={getMenuId(deal.id)} className="relative z-1 -mt-1 -mr-1 shrink-0">
            <MoveMenu deal={deal} stages={stages} onMove={onMove} />
          </span>
        )}
      </div>
      {value && <p className="text-body-xs-medium text-secondary tabular-nums">{value}</p>}
      {deal.is_late && deal.expected_close && (
        <p className="flex flex-wrap gap-x-1.5 text-body-xs-regular text-tertiary">
          {t("deals.closes")}
          <LateText isLate>{formatDay(deal.expected_close)}</LateText>
        </p>
      )}
      <div className="flex items-end justify-between gap-2 text-body-xs-regular text-secondary">
        <NextStepText step={deal.next_step} />
        {deal.owner && (
          <span className="shrink-0" title={deal.owner.name}>
            <span className="sr-only">{deal.owner.name}</span>
            <span aria-hidden="true">
              <Avatar
                size="sm"
                src={getFileURL(deal.owner.avatar_url ?? "")}
                alt=""
                fallback={deal.owner.name.charAt(0)}
              />
            </span>
          </span>
        )}
      </div>
    </article>
  );
}
