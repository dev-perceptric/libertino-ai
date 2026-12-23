/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

// plane imports
import { Icon } from "@makeplane/propel/components/icon";
import { IconButton } from "@makeplane/propel/components/icon-button";
import { Menu, MenuContent, MenuItem, MenuTrigger } from "@makeplane/propel/components/menu";
import {
  DeleteOutline,
  EditOutline,
  MoreHorizontalOutline,
  TickCircleOutline,
  UndoOutline,
} from "@makeplane/propel/icons";
import { useTranslation } from "@plane/i18n";
import type { TMilestone, TMilestoneState } from "@plane/types";

type Props = {
  milestone: TMilestone;
  onEdit: () => void;
  onDelete: () => void;
  onChangeState: (state: TMilestoneState) => void;
};

export function MilestoneMenu(props: Props) {
  const { milestone, onEdit, onDelete, onChangeState } = props;
  // hooks
  const { t } = useTranslation();
  // derived values
  const isDone = milestone.state === "done";

  return (
    <Menu>
      <MenuTrigger
        render={
          <IconButton
            variant="ghost"
            size="sm"
            aria-label={t("project_milestones.options", { name: milestone.name })}
            icon={<Icon icon={MoreHorizontalOutline} />}
          />
        }
      />
      <MenuContent side="bottom" align="end">
        <MenuItem
          icon={<Icon icon={isDone ? UndoOutline : TickCircleOutline} />}
          label={t(isDone ? "project_milestones.mark_planned" : "project_milestones.mark_done")}
          onClick={() => onChangeState(isDone ? "planned" : "done")}
        />
        <MenuItem icon={<Icon icon={EditOutline} />} label={t("project_milestones.edit")} onClick={onEdit} />
        <MenuItem
          variant="danger"
          icon={<Icon icon={DeleteOutline} />}
          label={t("project_milestones.delete.action")}
          onClick={onDelete}
        />
      </MenuContent>
    </Menu>
  );
}
