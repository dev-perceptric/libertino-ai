/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

export type DrawnFigure =
  | "bell"
  | "board"
  | "bricks"
  | "bubbles"
  | "calendar"
  | "chairs"
  | "clock"
  | "domino"
  | "doors"
  | "envelope"
  | "faders"
  | "funnel"
  | "reader"
  | "receipt"
  | "stamp"
  | "tokens";

/** Draws the figure into the element and plays it. Returns what stops and removes it. */
export function mountDrawnFigure(element: HTMLElement, name: DrawnFigure): () => void;
