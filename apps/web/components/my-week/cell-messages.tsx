/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

// plane imports
import { TextButton } from "@makeplane/propel/components/text-button";
import { useTranslation } from "@plane/i18n";
// local imports
import type { TCellDraft } from "./use-cell-saver";
import { isProblem } from "./week-cell";

type Props = {
  drafts: readonly TCellDraft[];
  getId: (draft: TCellDraft) => string;
  getLabel: (draft: TCellDraft) => string;
  onGoOn: (draft: TCellDraft) => void;
};

/** What went wrong in which cell, and what to do about it. */
export function CellMessages(props: Props) {
  const { drafts, getId, getLabel, onGoOn } = props;
  // hooks
  const { t } = useTranslation();

  const getAction = ({ status, canGoOn }: TCellDraft): string | undefined => {
    if (status === "ask") return t("time_weeks.hours.yes");
    if (status !== "failed") return undefined;
    return t(canGoOn ? "time_weeks.week.save_anyway" : "time_weeks.week.try_again");
  };

  return (
    // Always here, so a screen reader hears what's added
    <div role="status" className="flex flex-col gap-1.5 empty:hidden">
      {drafts.filter(isProblem).map((draft) => {
        const action = getAction(draft);
        return (
          <p
            key={getId(draft)}
            id={getId(draft)}
            className="flex flex-wrap items-center gap-x-2 text-body-xs-regular text-primary"
          >
            <span className="font-medium">{getLabel(draft)}</span>
            <span className={draft.status === "ask" ? "text-secondary" : "text-danger-primary"}>{draft.message}</span>
            {action && <TextButton size="md" variant="primary" label={action} onClick={() => onGoOn(draft)} />}
          </p>
        );
      })}
    </div>
  );
}
