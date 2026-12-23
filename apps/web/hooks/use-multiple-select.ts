/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import type { KeyboardEvent as ReactKeyboardEvent, MouseEvent, RefObject } from "react";
import { useCallback, useEffect, useMemo, useRef } from "react";
// plane imports
import { setToast } from "@plane/blocks/toast";
import { useTranslation } from "@plane/i18n";
// hooks
import { useMultipleSelectStore } from "@/hooks/store/use-multiple-select-store";
// store
import { MAX_BULK_ITEMS } from "@/store/multiple_select.store";

export type TEntityDetails = {
  entityID: string;
  groupID: string;
};

type Props = {
  containerRef: RefObject<HTMLElement | null>;
  disabled: boolean;
  entities: Record<string, string[]>; // { groupID: entityIds[] }
  /** Leaves out what the person can't change. */
  isSelectable?: (entityID: string) => boolean;
  /** Columns stand side by side, so the arrow keys and ranges stay in one. */
  stayInGroup?: boolean;
};

export type TSelectionHelper = {
  handleEntityClick: (event: MouseEvent | ReactKeyboardEvent, entityID: string, groupId: string) => void;
  getIsEntitySelected: (entityID: string) => boolean;
  getIsEntityActive: (entityID: string) => boolean;
  handleGroupClick: (groupID: string) => void;
  isGroupSelected: (groupID: string) => "empty" | "partial" | "complete";
  isGroupSelectable: (groupID: string) => boolean;
  /** Once something is selected, every checkbox shows. */
  getIsSelectionActive: () => boolean;
  isSelectionDisabled: boolean;
};

const STEPS: Readonly<Record<string, number>> = { ArrowDown: 1, ArrowUp: -1 };

/** Things in a row that use these keys themselves. */
const OWN_KEYS = "button, input, select, textarea, [contenteditable], [role='checkbox'], [role='combobox']";

/** In a table, the first cell stands for the whole row. */
const rowOf = (target: EventTarget | null): HTMLElement | null =>
  target instanceof Element
    ? (target.closest<HTMLElement>("[data-row-id]") ??
      target.closest("tr")?.querySelector<HTMLElement>("[data-row-id]") ??
      null)
    : null;

const detailsOf = (row: HTMLElement): TEntityDetails => ({
  entityID: row.dataset.rowId ?? "",
  groupID: row.dataset.rowGroupId ?? "",
});

const CHECKBOX = "[role='checkbox']";

/** The arrow keys keep to the checkboxes for someone who's on one, and to the rows for everyone else. */
const focusRow = (row: HTMLElement, isOnCheckbox: boolean): void => {
  const checkbox = isOnCheckbox ? row.querySelector<HTMLElement>(CHECKBOX) : null;
  const target = checkbox ?? (row.matches("a, td") ? row : row.querySelector("a"));
  target?.focus();
  target?.scrollIntoView({ block: "nearest" });
};

export const useMultipleSelect = (props: Props): TSelectionHelper => {
  const { containerRef, disabled, entities, isSelectable, stayInGroup = false } = props;
  // store hooks
  const store = useMultipleSelectStore();
  const {
    selectEntities,
    deselectEntities,
    updateActiveEntityDetails,
    getLastSelectedEntityDetails,
    getIsEntitySelected,
    getIsEntityActive,
  } = store;
  // plane hooks
  const { t } = useTranslation();

  const entitiesList: TEntityDetails[] = useMemo(
    () =>
      Object.entries(entities).flatMap(([groupID, entityIDs]) =>
        (entityIDs ?? [])
          .filter((entityID) => !isSelectable || isSelectable(entityID))
          .map((entityID) => ({ entityID, groupID }))
      ),
    [entities, isSelectable]
  );

  const select = useCallback(
    (selected: TEntityDetails[]) => {
      if (selectEntities(selected)) return;
      setToast({
        type: "info",
        title: t("bulk_changes.select.limit_title"),
        message: t("bulk_changes.select.limit", { max: MAX_BULK_ITEMS }),
      });
    },
    [selectEntities, t]
  );

  const toggle = useCallback(
    (toggled: TEntityDetails[], isSelected: boolean) =>
      isSelected ? deselectEntities(toggled.map((entity) => entity.entityID)) : select(toggled),
    [deselectEntities, select]
  );

  /**
   * @description toggle entity selection, or everything since the last one with shift
   */
  const handleEntityClick = useCallback(
    (e: MouseEvent | ReactKeyboardEvent, entityID: string, groupID: string) => {
      if (disabled) return;
      const isSelected = getIsEntitySelected(entityID);
      const last = getLastSelectedEntityDetails();
      const range = stayInGroup ? entitiesList.filter((entity) => entity.groupID === groupID) : entitiesList;
      const ends = [last, { entityID, groupID }].map((details) =>
        range.findIndex((entity) => entity.entityID === details?.entityID && entity.groupID === details?.groupID)
      );
      const from = Math.min(...ends);
      // Work items under another one aren't in the list, so a range can't start or end there
      const isRange = e.shiftKey && last && from >= 0;
      toggle(isRange ? range.slice(from, Math.max(...ends) + 1) : [{ entityID, groupID }], isSelected);
    },
    [disabled, entitiesList, getIsEntitySelected, getLastSelectedEntityDetails, stayInGroup, toggle]
  );

  /**
   * @description check if any entity of the group is selected
   * @param {string} groupID
   */
  const isGroupSelected = useCallback(
    (groupID: string) => {
      const groupEntities = entitiesList.filter((entity) => entity.groupID === groupID);
      const totalSelected = groupEntities.filter((entity) => getIsEntitySelected(entity.entityID)).length;
      if (!totalSelected) return "empty";
      return totalSelected === groupEntities.length ? "complete" : "partial";
    },
    [entitiesList, getIsEntitySelected]
  );

  const isGroupSelectable = useCallback(
    (groupID: string) => !disabled && entitiesList.some((entity) => entity.groupID === groupID),
    [disabled, entitiesList]
  );

  /**
   * @description select the whole group, or nothing of it
   * @param {string} groupID
   */
  const handleGroupClick = useCallback(
    (groupID: string) => {
      if (disabled) return;
      toggle(
        entitiesList.filter((entity) => entity.groupID === groupID),
        isGroupSelected(groupID) === "complete"
      );
    },
    [disabled, entitiesList, isGroupSelected, toggle]
  );

  // Arrow keys go through the rows, with shift they select on the way, and space selects. Menus and dialogs are
  // outside of the list, so their keys never get here
  const handleKeyDown = (e: KeyboardEvent): void => {
    if (e.ctrlKey || e.metaKey || e.altKey || !(e.target instanceof Element)) return;
    const row = rowOf(e.target);
    const isOnCheckbox = e.target.matches(CHECKBOX);
    // A checkbox uses space itself, and no arrow keys
    if (!row || (e.target.closest(OWN_KEYS) && !(isOnCheckbox && STEPS[e.key]))) return;
    const details = detailsOf(row);
    const canSelect = ({ entityID }: TEntityDetails): boolean => !isSelectable || isSelectable(entityID);

    if (e.key === " ") {
      e.preventDefault();
      if (canSelect(details)) toggle([details], getIsEntitySelected(details.entityID));
      return;
    }
    const step = STEPS[e.key];
    // The table moves through its cells on its own
    if (!step || (!e.shiftKey && !isOnCheckbox && row.matches("td"))) return;

    const rows = [...(containerRef.current?.querySelectorAll<HTMLElement>("[data-row-id]") ?? [])].filter(
      (other) => !stayInGroup || other.dataset.rowGroupId === details.groupID
    );
    const next = rows[rows.indexOf(row) + step];
    e.preventDefault();
    e.stopPropagation();
    if (!next) return;
    if (e.shiftKey) select([details, detailsOf(next)].filter(canSelect));
    focusRow(next, isOnCheckbox);
  };
  const latestKeyDown = useRef(handleKeyDown);
  useEffect(() => {
    latestKeyDown.current = handleKeyDown;
  });

  useEffect(() => {
    const container = containerRef.current;
    if (disabled || !container) return;

    const handleFocus = (e: FocusEvent): void => {
      const row = rowOf(e.target);
      const isKeyboard = e.target instanceof Element && e.target.matches(":focus-visible");
      updateActiveEntityDetails(row && isKeyboard ? detailsOf(row) : null);
    };
    const handleBlur = (): void => updateActiveEntityDetails(null);
    const handleKey = (e: KeyboardEvent): void => latestKeyDown.current(e);

    container.addEventListener("focusin", handleFocus);
    container.addEventListener("focusout", handleBlur);
    container.addEventListener("keydown", handleKey);
    return () => {
      container.removeEventListener("focusin", handleFocus);
      container.removeEventListener("focusout", handleBlur);
      container.removeEventListener("keydown", handleKey);
      updateActiveEntityDetails(null);
    };
  }, [containerRef, disabled, updateActiveEntityDetails]);

  /**
   * @description helper functions for selection
   */
  return useMemo(
    () => ({
      handleEntityClick,
      getIsEntitySelected,
      getIsEntityActive,
      handleGroupClick,
      isGroupSelected,
      isGroupSelectable,
      getIsSelectionActive: () => store.isSelectionActive,
      isSelectionDisabled: disabled,
    }),
    [
      disabled,
      getIsEntityActive,
      getIsEntitySelected,
      handleEntityClick,
      handleGroupClick,
      isGroupSelectable,
      isGroupSelected,
      store,
    ]
  );
};
