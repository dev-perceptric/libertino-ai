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

export type MountedFigure = {
  setPlaying: (isPlaying: boolean) => void;
  /** Stops the figure and removes what it added to the element */
  remove: () => void;
};

/** Draws the figure into the element, at rest. */
export function mountDrawnFigure(element: HTMLElement, name: DrawnFigure): MountedFigure;
