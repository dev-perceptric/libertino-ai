/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

// plane imports
import { API_BASE_URL } from "@plane/constants";
import type {
  TAnswer,
  TAnswerClients,
  TAnswerKey,
  TAnswerParams,
  TAnswerQuestion,
  TAnswerRecords,
} from "@plane/types";
// helpers
import { readApi } from "@/helpers/api-answer.helper";
// services
import { APIService } from "@/services/api.service";
import type { TReportReader } from "@/services/reports.service";

/** The number someone clicked. An empty row is the total. */
export type TAnswerNumber = { row: string; column: string; currency?: string };

export type TAnswerFilePayload = TAnswerParams & {
  name: string;
  /** The words of the file, in the reader's language */
  labels: Record<string, string>;
};

/** Questions with an answer that's ready. */
export class ReportAnswersService extends APIService {
  constructor() {
    super(API_BASE_URL);
  }

  private at(workspaceSlug: string, path = ""): string {
    return `/api/workspaces/${workspaceSlug}/reports/questions/${path}`;
  }

  questions(workspaceSlug: string, reader: TReportReader): Promise<TAnswerQuestion[]> {
    return readApi(this.get(this.at(workspaceSlug), { params: reader }));
  }

  answer(
    workspaceSlug: string,
    key: TAnswerKey,
    params: TAnswerParams & TReportReader
  ): Promise<TAnswer | TAnswerClients> {
    return readApi(this.get(this.at(workspaceSlug, `${key}/`), { params }));
  }

  /** What a number is made of. */
  records(
    workspaceSlug: string,
    key: TAnswerKey,
    params: TAnswerParams & TReportReader & TAnswerNumber & { limit: number; offset: number }
  ): Promise<TAnswerRecords> {
    return readApi(this.get(this.at(workspaceSlug, `${key}/records/`), { params }));
  }

  file(workspaceSlug: string, key: TAnswerKey, data: TAnswerFilePayload & TReportReader): Promise<Blob> {
    return readApi(this.post(this.at(workspaceSlug, `${key}/csv/`), data, { responseType: "blob" }));
  }
}
