/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useRef } from "react";
import { sortBy } from "lodash-es";
// plane imports
import {
  Combobox,
  ComboboxContent,
  ComboboxItem,
  ComboboxList,
  ComboboxSearch,
} from "@makeplane/propel/components/combobox";
import { Button } from "@makeplane/propel/components/button";
import { useFilter } from "@makeplane/propel/components/combobox";
import { useTranslation } from "@plane/i18n";
import type { TPlanProject } from "@plane/types";
import { cn } from "@plane/utils";
// local imports
import { getProjectColor } from "./helper";
import type { TPlanRow } from "./use-plan-rows";

export type TQuickBook = {
  row: TPlanRow;
  first_day: string;
  last_day: string;
  /** "Jan 4 – 8, 40h" */
  label: string;
  anchor: Element;
};

type Props = {
  picked: TQuickBook;
  /** Where the reader can book this person. */
  projects: readonly TPlanProject[];
  onPick: (project: TPlanProject) => void;
  onMore: () => void;
  onClose: () => void;
};

/** After dragging over some days: which project? One choice, and it's booked. */
export function QuickBook(props: Props) {
  const { picked, projects, onPick, onMore, onClose } = props;
  const { row, label, anchor } = picked;
  // refs
  const isDone = useRef(false);
  // hooks
  const { contains } = useFilter();
  const { t } = useTranslation();
  // derived values
  const isOn = (project: TPlanProject) => !row.person || project.team_ids.includes(row.id);
  // The project of the row comes first, then the ones they're on
  const getRank = (project: TPlanProject) => {
    if (project.id === row.projectId) return 0;
    return isOn(project) ? 1 : 2;
  };
  const items = sortBy(projects, getRank);

  return (
    <Combobox<TPlanProject>
      open
      items={items}
      value={null}
      itemToStringLabel={(project) => project.name}
      filter={(project, query) => contains(project.name, query)}
      onValueChange={(project) => {
        if (!project || isDone.current) return;
        isDone.current = true;
        onPick(project);
      }}
      onOpenChange={(open) => !open && onClose()}
      autoHighlight
    >
      <ComboboxContent
        anchor={anchor}
        side="bottom"
        align="start"
        sizing="auto"
        aria-label={`${row.name}, ${label}`}
        search={
          <ComboboxSearch
            // The list opens because of a drag, so the next thing is to type or pick
            // oxlint-disable-next-line jsx-a11y/no-autofocus
            autoFocus
            placeholder={t("planning.book.pick_project")}
            aria-label={t("planning.book.pick_project")}
          />
        }
        footer={<Button variant="ghost" size="md" stretch="full" label={t("planning.book.more")} onClick={onMore} />}
      >
        <ComboboxList aria-label={t("planning.form.project")}>
          {(project: TPlanProject) => (
            <ComboboxItem
              key={project.id}
              value={project}
              label={project.name}
              icon={
                <span
                  aria-hidden="true"
                  className={cn("size-2.5 rounded-full border-4", getProjectColor(project.id))}
                />
              }
              trailing={
                isOn(project) ? undefined : (
                  <span className="text-caption-sm-regular text-tertiary">{t("planning.book.adds")}</span>
                )
              }
            />
          )}
        </ComboboxList>
      </ComboboxContent>
    </Combobox>
  );
}
