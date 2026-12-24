/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

// plane imports
import { Icon } from "@makeplane/propel/components/icon";
import { IconButton } from "@makeplane/propel/components/icon-button";
import {
  Menu,
  MenuContent,
  MenuGroup,
  MenuItem,
  MenuLabel,
  MenuSeparator,
  MenuTrigger,
} from "@makeplane/propel/components/menu";
import { CloseCircleOutline, MoreHorizontalOutline, TickCircleOutline } from "@makeplane/propel/icons";
import { useTranslation } from "@plane/i18n";
import type { TDeal, TDealStage } from "@plane/types";
// local imports
import { isOpenStage, useDealNames } from "./helper";
import { loseDialog, winWizard } from "./opener";

type Props = {
  deal: Pick<TDeal, "id" | "name" | "stage_id">;
  stages: readonly TDealStage[];
  onMove: (stage: TDealStage) => void;
};

/** Everything that dragging does, for people who can't or don't want to drag. */
export function MoveMenu(props: Props) {
  const { deal, stages, onMove } = props;
  // hooks
  const names = useDealNames();
  const { t } = useTranslation();

  return (
    <Menu>
      <MenuTrigger
        render={
          <IconButton
            variant="ghost"
            size="sm"
            aria-label={t("deals.move.label", { deal: deal.name })}
            icon={<Icon icon={MoreHorizontalOutline} />}
          />
        }
      />
      <MenuContent side="bottom" align="end">
        <MenuGroup>
          <MenuLabel>{t("deals.move.to")}</MenuLabel>
          {stages.filter(isOpenStage).map((stage) => (
            <MenuItem
              key={stage.id}
              icon={<StageDot color={stage.color} />}
              label={names.stage(stage)}
              selected={stage.id === deal.stage_id}
              onClick={() => {
                if (stage.id !== deal.stage_id) onMove(stage);
              }}
            />
          ))}
        </MenuGroup>
        <MenuSeparator />
        <MenuItem
          icon={<Icon icon={TickCircleOutline} />}
          label={t("deals.stages.won")}
          onClick={() => winWizard.open({ id: deal.id, name: deal.name })}
        />
        <MenuItem
          icon={<Icon icon={CloseCircleOutline} />}
          label={t("deals.stages.lost")}
          onClick={() => loseDialog.open({ id: deal.id, name: deal.name })}
        />
      </MenuContent>
    </Menu>
  );
}

export function StageDot(props: { color: string }) {
  return (
    <span className="grid size-4 shrink-0 place-items-center" aria-hidden="true">
      <span className="size-2.5 rounded-full" style={{ backgroundColor: props.color }} />
    </span>
  );
}
