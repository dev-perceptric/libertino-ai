/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import type { CSSProperties } from "react";
import { useEffect, useRef } from "react";
import { cn } from "@plane/utils";
import type { DrawnFigure } from "./drawn";
import type { LibraryFigure } from "./library";

export type FigureName = `library:${LibraryFigure}` | `drawn:${DrawnFigure}`;

type Props = {
  name: FigureName;
  className?: string;
};

const COLORS = {
  "--hairline-plate": "var(--bg-surface-1)",
  "--hairline-hi": "var(--border-accent-strong)",
  "--hairline-edge": "var(--txt-tertiary)",
  "--hairline-mid": "var(--txt-placeholder)",
  "--hairline-lo": "var(--border-strong)",
  "--hairline-stroke": 1.1,
} as CSSProperties;

/** Both sets load on demand, so a screen that isn't empty never downloads them. */
const mountFigure = async (element: HTMLElement, name: FigureName): Promise<() => void> => {
  const [set, figure] = name.split(":") as [string, string];
  if (set === "library") {
    const { mountLibraryFigure } = await import("./library");
    return mountLibraryFigure(element, figure as LibraryFigure);
  }
  const { mountDrawnFigure } = await import("./drawn");
  return mountDrawnFigure(element, figure as DrawnFigure);
};

/**
 * A line drawing that moves on its own and follows the pointer. It only decorates the text next to
 * it, so assistive technology and the Tab key skip it, and a drawing that fails to load leaves its
 * space empty. It rests when it's off screen and when the reader asked for less motion.
 */
export function HairlineFigure({ name, className }: Props) {
  const hostRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    // A new element per run: the drawing loads late, and must never land in an element another run uses.
    const element = document.createElement("div");
    element.tabIndex = -1;
    hostRef.current?.append(element);
    let isGone = false;
    let remove: (() => void) | undefined;

    mountFigure(element, name)
      .then((removeFigure) => {
        if (isGone) removeFigure();
        else remove = removeFigure;
        return undefined;
      })
      .catch((error: unknown) => console.error(`[EmptyState] Figure "${name}" failed to load.`, error));

    return () => {
      isGone = true;
      remove?.();
      element.remove();
    };
  }, [name]);

  return (
    <div
      ref={hostRef}
      aria-hidden="true"
      style={COLORS}
      className={cn(
        "aspect-5/4 w-40 shrink-0 [&_svg]:transition-opacity [&_svg]:duration-200 [&_svg]:starting:opacity-0",
        className
      )}
    />
  );
}
