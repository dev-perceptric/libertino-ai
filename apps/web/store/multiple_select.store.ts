/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { action, computed, makeObservable, observable } from "mobx";
import { computedFn } from "mobx-utils";
// hooks
import type { TEntityDetails } from "@/hooks/use-multiple-select";

/** The server changes this many work items at once. */
export const MAX_BULK_ITEMS = 1000;

export type IMultipleSelectStore = {
  // computed functions
  isSelectionActive: boolean;
  selectedEntityIds: string[];
  // helper actions
  getIsEntitySelected: (entityID: string) => boolean;
  getIsEntityActive: (entityID: string) => boolean;
  getLastSelectedEntityDetails: () => TEntityDetails | null;
  // entity actions
  /** Answers false when there was no room for all of them. */
  selectEntities: (entities: TEntityDetails[]) => boolean;
  deselectEntities: (entityIDs: string[]) => void;
  updateActiveEntityDetails: (entityDetails: TEntityDetails | null) => void;
  clearSelection: () => void;
};

/**
 * @description the MultipleSelectStore keeps the selected entities, by id: one that's shown in two groups counts once
 * @description use the useMultipleSelectStore custom hook to access the observables
 * @description use the useMultipleSelect custom hook for keyboard and mouse interaction on top of the store
 */
export class MultipleSelectStore implements IMultipleSelectStore {
  // observables
  selectedEntities = observable.map<string, TEntityDetails>({}, { deep: false });
  lastSelectedEntityDetails: TEntityDetails | null = null;
  activeEntityDetails: TEntityDetails | null = null;

  constructor() {
    makeObservable(this, {
      // observables
      lastSelectedEntityDetails: observable.ref,
      activeEntityDetails: observable.ref,
      // computed functions
      isSelectionActive: computed,
      selectedEntityIds: computed,
      // actions
      selectEntities: action,
      deselectEntities: action,
      updateActiveEntityDetails: action,
      clearSelection: action,
    });
  }

  get isSelectionActive() {
    return this.selectedEntities.size > 0;
  }

  get selectedEntityIds() {
    return [...this.selectedEntities.keys()];
  }

  // helper actions
  /**
   * @description returns if the entity is selected or not
   * @param {string} entityID
   * @returns {boolean}
   */
  getIsEntitySelected = (entityID: string): boolean => this.selectedEntities.has(entityID);

  /**
   * @description returns if the focus is on the entity
   * @param {string} entityID
   * @returns {boolean}
   */
  getIsEntityActive = computedFn((entityID: string): boolean => this.activeEntityDetails?.entityID === entityID);

  /**
   * @description get the last selected entity details, where a range starts
   * @returns {TEntityDetails}
   */
  getLastSelectedEntityDetails = () => this.lastSelectedEntityDetails;

  // entity actions
  selectEntities = (entities: TEntityDetails[]): boolean => {
    const added = entities.filter((entity) => !this.selectedEntities.has(entity.entityID));
    const room = MAX_BULK_ITEMS - this.selectedEntities.size;
    added.slice(0, room).forEach((entity) => this.selectedEntities.set(entity.entityID, entity));
    this.lastSelectedEntityDetails = entities.at(-1) ?? this.lastSelectedEntityDetails;
    return added.length <= room;
  };

  deselectEntities = (entityIDs: string[]) => {
    entityIDs.forEach((entityID) => this.selectedEntities.delete(entityID));
    if (!this.selectedEntities.size) this.lastSelectedEntityDetails = null;
  };

  /**
   * @description update active entity
   * @param {TEntityDetails} entityDetails
   */
  updateActiveEntityDetails = (entityDetails: TEntityDetails | null) => {
    this.activeEntityDetails = entityDetails;
  };

  /**
   * @description clear selection and reset all the observables
   */
  clearSelection = () => {
    this.selectedEntities.clear();
    this.lastSelectedEntityDetails = null;
  };
}
