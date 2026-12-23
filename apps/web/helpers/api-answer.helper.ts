/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { isAxiosError } from "axios";

/** What the server said, or nothing when there was no answer. The answer to a request for a file is a file too. */
export const readApiError = async (error: unknown): Promise<unknown> => {
  const response = isAxiosError(error) ? error.response : undefined;
  const data: unknown = response?.data;
  if (typeof data !== "object" || !data) return undefined;
  if (!(data instanceof Blob)) return { ...data, status: response?.status };
  try {
    return { ...JSON.parse(await data.text()), status: response?.status };
  } catch {
    // Not from our server, such as a page of a proxy in between
    return undefined;
  }
};

/** The data of an answer. Throws what the server said, with its status. */
export const readApi = async <T>(request: Promise<{ data: T }>): Promise<T> => {
  try {
    return (await request).data;
  } catch (error) {
    // Without an answer there's still something to throw, or a page would go on waiting
    throw (await readApiError(error)) ?? error;
  }
};
