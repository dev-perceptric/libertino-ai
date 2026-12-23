/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useEffect, useState } from "react";
import { reverse } from "lodash-es";

/**
 * Keeps the keyboard in place when a row goes away. Give it ids, the best one first. After the next render the first
 * one that's still on the page gets the focus.
 */
export const useFocusNext = () => {
  const [ids, setIds] = useState<readonly string[]>([]);

  useEffect(() => {
    for (const id of ids) {
      const element = document.getElementById(id);
      if (!element) continue;
      element.focus();
      return;
    }
  }, [ids]);

  return setIds;
};

/** The ids of the rows that are nearest to one: itself, what follows, and what comes before. */
export const getNearest = (ids: readonly string[], id: string) => {
  const place = Math.max(ids.indexOf(id), 0);
  return [...ids.slice(place), ...reverse(ids.slice(0, place))];
};
