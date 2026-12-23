/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

// hooks
import { useInstance } from "@/hooks/store/use-instance";

const MEGABYTE = 1024 * 1024;

/** The most one file can have, in bytes. */
export const useFileLimit = (): number => {
  const { config } = useInstance();
  return config?.file_size_limit ?? 5 * MEGABYTE;
};
