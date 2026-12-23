/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { action, makeObservable, observable } from "mobx";
// plane imports
import { ALL_ISSUES } from "@plane/constants";
import type { THoursSum, TIssueOrderByOptions, TIssuesResponse, TListHours } from "@plane/types";
// local imports
import { getGroupKey } from "./helpers/base-issues-utils";

const WAIT = 1000;

type TItem = TListHours["items"][string];
type TReload = () => Promise<TIssuesResponse | undefined>;

/** Where a value for sorting is in what the server sends with an item */
const PLACES: Partial<Record<TIssueOrderByOptions, 0 | 1 | 2>> = {
  planned_minutes: 0,
  "-planned_minutes": 0,
  worked_minutes: 1,
  "-worked_minutes": 1,
  budget_line: 2,
  "-budget_line": 2,
};

/** Planned and worked hours next to one list of work items. Empty unless the list was asked for with them. */
export class IssueHours {
  items: Record<string, TItem> = {};
  /** Of sub-items that were opened under a row. They come with a request of their own. */
  nested: Record<string, TItem> = {};
  groups: Record<string, THoursSum> = {};
  total: THoursSum | undefined = undefined;
  isLoaded = false;

  /** Asks for the same list again. The list of the hours comes along, and only that is used. */
  private reload: TReload | undefined = undefined;
  private timer: ReturnType<typeof setTimeout> | undefined = undefined;

  constructor() {
    makeObservable(this, {
      items: observable,
      nested: observable,
      groups: observable,
      total: observable.ref,
      isLoaded: observable,
      add: action.bound,
      addNested: action.bound,
      clear: action.bound,
    });
  }

  private find(issueId: string): TItem | undefined {
    return this.items[issueId] ?? this.nested[issueId];
  }

  of(issueId: string): THoursSum | undefined {
    const item = this.find(issueId);
    return item && (item[0] || item[1]) ? [item[0], item[1]] : undefined;
  }

  lineOf(issueId: string): string | undefined {
    return this.find(issueId)?.[2] ?? undefined;
  }

  ofGroup(groupId?: string, subGroupId?: string): THoursSum | undefined {
    if (!groupId || groupId === ALL_ISSUES) return this.total;
    return this.groups[getGroupKey(groupId, subGroupId)];
  }

  /** What an item is sorted by. Without anything it goes last, whichever way the list is sorted. */
  sortValue(issueId: string, order: TIssueOrderByOptions): string | number | undefined {
    const place = PLACES[order];
    const value = place === undefined ? undefined : this.items[issueId]?.[place];
    return (typeof value === "string" ? value.toLowerCase() : value) || undefined;
  }

  /** The sums only come with the first page of a list. */
  add(hours: TListHours | undefined): void {
    if (!hours) return;
    this.isLoaded = true;
    this.items = { ...this.items, ...hours.items };
    if (hours.groups) this.groups = hours.groups;
    if (hours.total) this.total = hours.total;
  }

  addNested(hours: TListHours | undefined): void {
    if (hours) this.nested = { ...this.nested, ...hours.items };
  }

  clear(): void {
    clearTimeout(this.timer);
    this.items = {};
    this.nested = {};
    this.groups = {};
    this.total = undefined;
    this.isLoaded = false;
  }

  /** How to ask for the hours of this list again, for `loadAgain`. */
  readWith(reload: TReload): void {
    this.reload = reload;
  }

  /** Something moved, or time was saved. Several changes in a row only ask once. */
  loadSoon(): void {
    clearTimeout(this.timer);
    if (this.isLoaded) this.timer = setTimeout(() => void this.loadAgain(), WAIT);
  }

  async loadAgain(): Promise<void> {
    const { reload } = this;
    if (!reload || !this.isLoaded) return;
    try {
      const response = await reload();
      // The list on screen can be another one by now
      if (!response?.hours || reload !== this.reload || !this.isLoaded) return;
      this.items = {};
      this.add(response.hours);
    } catch (error) {
      // The hours from before stay, and the next change asks again
      console.error("Hours weren't loaded", error);
    }
  }
}
