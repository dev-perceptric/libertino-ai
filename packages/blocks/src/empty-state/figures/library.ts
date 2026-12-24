/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import {
  basket,
  cabinet,
  drawer,
  exploded,
  format,
  lockers,
  loupe,
  padlock,
  patch,
  plot,
  plug,
  query,
  rail,
  rebuild,
  relay,
  riffle,
  settle,
  slow,
  terminal,
  turntable,
  vault,
} from "@lucasmarkes/hairline";
import type { MountedFigure } from "./drawn";

/** Figures that come with Hairline. */
const LIBRARY = {
  basket,
  cabinet,
  drawer,
  exploded,
  format,
  lockers,
  loupe,
  padlock,
  patch,
  plot,
  plug,
  query,
  rail,
  rebuild,
  relay,
  riffle,
  settle,
  slow,
  terminal,
  turntable,
  vault,
};

export type LibraryFigure = keyof typeof LIBRARY;

export const mountLibraryFigure = (element: HTMLElement, name: LibraryFigure): MountedFigure => {
  const figure = LIBRARY[name](element, { play: false });
  return { setPlaying: (isPlaying) => figure.update({ play: isPlaying }), remove: figure.destroy };
};
