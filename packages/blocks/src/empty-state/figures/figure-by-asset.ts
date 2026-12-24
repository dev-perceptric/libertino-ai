/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import type { FigureName } from "./hairline-figure";

/** The figure each empty state shows, by what's missing. */
export const FIGURE_BY_ASSET = {
  activity: "library:terminal",
  approval: "drawn:stamp",
  archive: "library:drawer",
  "archived-cycle": "library:drawer",
  "archived-module": "library:drawer",
  "archived-work-item": "library:drawer",
  automation: "drawn:domino",
  budget: "drawn:tokens",
  calendar: "drawn:calendar",
  chart: "library:plot",
  comment: "drawn:bubbles",
  contact: "drawn:chairs",
  customer: "drawn:doors",
  cycle: "library:turntable",
  dashboard: "library:plot",
  deal: "drawn:funnel",
  draft: "library:format",
  "error-404": "library:query",
  estimate: "drawn:tokens",
  expense: "drawn:receipt",
  export: "library:slow",
  file: "library:lockers",
  inbox: "drawn:bell",
  intake: "library:basket",
  "invalid-link": "library:plug",
  invoice: "drawn:envelope",
  label: "library:rail",
  link: "library:patch",
  members: "drawn:chairs",
  module: "library:rebuild",
  "no-access": "library:padlock",
  note: "library:riffle",
  page: "drawn:reader",
  priority: "library:plot",
  project: "drawn:bricks",
  proposal: "drawn:stamp",
  "request-form": "drawn:faders",
  search: "library:loupe",
  "server-error": "library:cabinet",
  stickies: "library:riffle",
  template: "library:settle",
  token: "library:vault",
  view: "library:exploded",
  webhook: "library:relay",
  widget: "library:exploded",
  "work-item": "drawn:board",
  workflow: "library:relay",
  worklog: "drawn:clock",
} as const satisfies Record<string, FigureName>;

export type EmptyStateAssetKey = keyof typeof FIGURE_BY_ASSET;
