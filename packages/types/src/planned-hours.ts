/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

/** The hours of one work item, all in minutes. */
export type TWorkItemHours = {
  planned_minutes: number | null;
  worked_minutes: number;
  /** With sub-items */
  planned_total: number;
  worked_total: number;
  is_over: boolean;
};

/** Planned and worked minutes */
export type THoursSum = [planned: number, worked: number];

/** Next to a page of work items, sub-items included. */
export type TListHours = {
  /** By work item. The last one is the name of its budget line. Without any of them it isn't in here. */
  items: Record<string, [planned: number, worked: number, line?: string | null]>;
  /** By group, and `<group>_<sub-group>` in a list with two. Only with the first page */
  groups?: Record<string, THoursSum>;
  total?: THoursSum;
};
