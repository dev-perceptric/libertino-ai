/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { range, uniqBy } from "lodash-es";

/** The server sends no more rows than this at once. */
const MOST_ROWS = 200;

type TRows<TRow> = { total: number; results: TRow[] };

/** The first `count` rows of a long list, in as many requests as that takes. */
export const loadRows = async <TRow extends { id: string }>(
  count: number,
  load: (limit: number, offset: number) => Promise<TRows<TRow>>
): Promise<TRows<TRow>> => {
  const parts = await Promise.all(
    range(0, count, MOST_ROWS).map((offset) => load(Math.min(MOST_ROWS, count - offset), offset))
  );
  return {
    total: parts[0]?.total ?? 0,
    // A row that arrives between two requests moves the others on
    results: uniqBy(
      parts.flatMap((part) => part.results),
      "id"
    ),
  };
};
