/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import useSWRInfinite from "swr/infinite";

type TPart<T> = { results: T[]; total: number };

type TOptions = {
  pageSize: number;
  refreshInterval?: number;
};

/** A list that loads in parts, for a server that takes an offset and a limit. */
export const usePagedList = <T>(
  key: string | null,
  load: (offset: number, limit: number) => Promise<TPart<T>>,
  options: TOptions
) => {
  const { pageSize, refreshInterval } = options;
  const { data, error, size, setSize, mutate } = useSWRInfinite(
    (index: number) => (key ? ([key, index] as const) : null),
    ([, index]) => load(index * pageSize, pageSize),
    // A list that moved up needs all of its parts again
    { revalidateAll: true, refreshInterval }
  );
  const total = data?.at(-1)?.total ?? 0;

  return {
    list: data && { results: data.flatMap(({ results }) => results), total },
    error,
    isLoadingMore: size > (data?.length ?? 0) && !error,
    loadMore: () => void setSize(size + 1),
    reload: () => void mutate(),
    /** After something was added at the end: load up to there, so the person sees it. */
    showLast: () => void setSize(Math.max(size, Math.ceil((total + 1) / pageSize))),
  };
};
