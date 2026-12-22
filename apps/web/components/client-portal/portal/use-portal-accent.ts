/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useEffect } from "react";
import { useTheme } from "next-themes";
// plane imports
import { generateColorPalette, getBrandMapping, hexToOKLCH, oklchToCSS } from "@plane/utils";

/** How light each step of Libertino's own accent is in dark mode, where buttons have dark text on a bright colour. */
const DARK_LIGHTNESS = {
  "100": 0.203,
  "200": 0.251,
  "300": 0.321,
  "400": 0.409,
  "500": 0.451,
  "600": 0.596,
  "700": 0.701,
  "800": 0.754,
  "900": 0.897,
  "1000": 0.941,
  "1100": 0.97,
  "1200": 0.986,
  default: 0.66,
};

const getDarkMapping = (accentColor: string): Record<string, string> => {
  const { c, h } = hexToOKLCH(accentColor);
  return Object.fromEntries(
    Object.entries(DARK_LIGHTNESS).map(([step, l]) => {
      // Very dark and very light steps can only hold a little colour
      const chroma = Math.min(c, 0.17) * Math.min(1, 4 * l * (1 - l));
      return [step, oklchToCSS({ l, c: chroma, h })];
    })
  );
};

/**
 * Show the portal in the agency's colour. It feeds the same `--brand-*` variables Libertino's own
 * buttons and links read, so everything else keeps its look. Cleared when the portal closes.
 */
export const usePortalAccent = (accentColor: string | undefined) => {
  const { resolvedTheme } = useTheme();
  const mode = resolvedTheme?.includes("dark") ? "dark" : "light";

  useEffect(() => {
    if (!accentColor) return;
    const { style } = document.documentElement;
    const mapping =
      mode === "dark" ? getDarkMapping(accentColor) : getBrandMapping(generateColorPalette(accentColor, mode));
    const names = Object.entries(mapping).map(([key, value]) => {
      style.setProperty(`--brand-${key}`, value);
      return `--brand-${key}`;
    });
    return () => names.forEach((name) => style.removeProperty(name));
  }, [accentColor, mode]);
};
