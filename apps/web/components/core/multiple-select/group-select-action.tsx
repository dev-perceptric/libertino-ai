/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { observer } from "mobx-react";
import { Checkbox } from "@makeplane/propel/components/checkbox";
import { useTranslation } from "@plane/i18n";
import { cn } from "@plane/utils";
// hooks
import type { TSelectionHelper } from "@/hooks/use-multiple-select";
// local imports
import { REVEALED, SHOWN } from "./reveal";

type Props = {
  className?: string;
  groupID: string;
  /** What the group is called. Without one, it's everything in the list. */
  name?: string;
  selectionHelpers: TSelectionHelper;
};

export const MultipleSelectGroupAction = observer(function MultipleSelectGroupAction(props: Props) {
  const { className, groupID, name, selectionHelpers } = props;
  // plane hooks
  const { t } = useTranslation();
  // derived values
  const groupSelectionStatus = selectionHelpers.isGroupSelected(groupID);

  if (!selectionHelpers.isGroupSelectable(groupID)) return null;

  return (
    <span className={cn("inline-flex", className, REVEALED, { [SHOWN]: selectionHelpers.getIsSelectionActive() })}>
      <Checkbox
        checked={groupSelectionStatus === "complete"}
        indeterminate={groupSelectionStatus === "partial"}
        aria-label={name ? t("bulk_changes.select.group", { group: name }) : t("bulk_changes.select.all")}
        onCheckedChange={() => selectionHelpers.handleGroupClick(groupID)}
      />
    </span>
  );
});
