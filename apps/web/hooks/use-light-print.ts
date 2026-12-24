/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useEffect } from "react";

const THEME = "data-theme";
const LIGHT = "light";

/** Paper is white, so a page prints in light colors whatever someone picked for their screen. */
export const useLightPrint = () => {
  useEffect(() => {
    const root = document.documentElement;
    let picked: string | null = null;
    const lighten = () => {
      // Some browsers say twice that they're about to print
      picked ??= root.getAttribute(THEME);
      root.setAttribute(THEME, LIGHT);
    };
    const restore = () => {
      if (picked) root.setAttribute(THEME, picked);
      picked = null;
    };
    window.addEventListener("beforeprint", lighten);
    window.addEventListener("afterprint", restore);
    return () => {
      window.removeEventListener("beforeprint", lighten);
      window.removeEventListener("afterprint", restore);
    };
  }, []);
};
