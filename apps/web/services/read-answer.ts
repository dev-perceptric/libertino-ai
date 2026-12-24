/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

/** What a request throws: the server's own answer, and the status. Without a connection there's no status. */
export type TRequestError = { error?: string; field?: string; status?: number };

/** The answer, or a `TRequestError` when the server says no. */
export const readAnswer = async <TAnswer>(request: Promise<{ data: TAnswer }>): Promise<TAnswer> => {
  try {
    return (await request).data;
  } catch (error) {
    const { response } = error as { response?: { data?: object; status: number } };
    throw { ...response?.data, status: response?.status };
  }
};
