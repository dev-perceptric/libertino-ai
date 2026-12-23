/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useEffect, useRef } from "react";

/** Puts the keyboard where someone goes on, once the button they pressed is gone. */
export const useNextFocus = <TBox extends HTMLElement>() => {
  const box = useRef<TBox>(null);
  const find = useRef<((box: TBox) => HTMLElement | null | undefined) | undefined>(undefined);

  // After every change, because the rows come from above
  useEffect(() => {
    if (!box.current || !find.current) return;
    find.current(box.current)?.focus();
    find.current = undefined;
  });

  const focusNext = (next: (box: TBox) => HTMLElement | null | undefined) => {
    find.current = next;
  };

  return { box, focusNext };
};
