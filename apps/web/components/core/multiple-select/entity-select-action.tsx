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
  groupId: string;
  id: string;
  /** What it's called, for people who can't see the row. */
  name: string;
  selectionHelpers: TSelectionHelper;
};

export const MultipleSelectEntityAction = observer(function MultipleSelectEntityAction(props: Props) {
  const { className, groupId, id, name, selectionHelpers } = props;
  // plane hooks
  const { t } = useTranslation();
  // derived values
  const isSelected = selectionHelpers.getIsEntitySelected(id);

  if (selectionHelpers.isSelectionDisabled) return null;

  return (
    <span className={cn("inline-flex", className, REVEALED, { [SHOWN]: selectionHelpers.getIsSelectionActive() })}>
      <Checkbox
        checked={isSelected}
        aria-label={t("bulk_changes.select.item", { name })}
        onClick={(e) => {
          e.stopPropagation();
          selectionHelpers.handleEntityClick(e, id, groupId);
        }}
      />
    </span>
  );
});
