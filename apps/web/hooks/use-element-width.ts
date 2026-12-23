/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useLayoutEffect, useState } from "react";

/** The width of an element, for a layout that depends on its own room. Undefined until it's on the page. */
export const useElementWidth = () => {
  const [element, ref] = useState<HTMLElement | null>(null);
  const [width, setWidth] = useState<number | undefined>();

  useLayoutEffect(() => {
    if (!element) return;
    setWidth(element.clientWidth);
    const observer = new ResizeObserver(() => setWidth(element.clientWidth));
    observer.observe(element);
    return () => observer.disconnect();
  }, [element]);

  return { ref, width };
};
