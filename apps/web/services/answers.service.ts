/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

// services
import { APIService } from "@/services/api.service";

/** What the server said, with its status, so a screen can tell "not there" from "no connection". */
export type TAnswerError = { error?: string; field?: string; code?: string; status?: number };

type TFailedResponse = { response?: { status?: number; data?: unknown } };

const toAnswerError = (error: unknown): TAnswerError => {
  const response = (error as TFailedResponse | undefined)?.response;
  // A crash or a proxy answers with a page of text, which nobody should see
  const data = typeof response?.data === "object" && response.data ? response.data : {};
  return { ...data, status: response?.status };
};

/** For services that hand on the data of an answer, or throw a `TAnswerError`. */
export abstract class AnswersService extends APIService {
  protected async read<TData>(request: Promise<{ data: TData }>): Promise<TData> {
    try {
      const response = await request;
      return response.data;
    } catch (error) {
      throw toAnswerError(error);
    }
  }
}
