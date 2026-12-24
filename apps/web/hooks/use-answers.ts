/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import useSWR from "swr";
import useSWRInfinite from "swr/infinite";
// plane imports
import type { TAnswer, TAnswerClients, TAnswerKey, TAnswerParams, TAnswerRecords } from "@plane/types";
// hooks
import { useCanSeeReports, useReportReader } from "@/hooks/use-reports";
// services
import type { TAnswerNumber } from "@/services/report-answers.service";
import { ReportAnswersService } from "@/services/report-answers.service";
import type { TReportError } from "@/services/reports.service";

export const answersService = new ReportAnswersService();

// Shares its start with the time lists, so the numbers follow when someone saves time
const ANSWERS_KEY = "TIME_TRACKING_ANSWERS";
const PAGE_SIZE = 50;
// Asking again won't open a question to someone, and there's a button for the rest
const ANSWER_ONCE = { shouldRetryOnError: false, revalidateOnFocus: false };

/** The questions this person can open. */
export const useQuestions = (workspaceSlug: string) => {
  const canView = useCanSeeReports(workspaceSlug);
  const reader = useReportReader();
  return useSWR(
    canView ? `${ANSWERS_KEY}_LIST_${workspaceSlug}` : null,
    () => answersService.questions(workspaceSlug, reader),
    { shouldRetryOnError: false }
  );
};

/** The answer to one question. While another period is on its way, the old numbers stay. */
export const useAnswer = (workspaceSlug: string, key: TAnswerKey, params: TAnswerParams) => {
  const canView = useCanSeeReports(workspaceSlug);
  const reader = useReportReader();
  const asked = JSON.stringify({ ...params, ...reader });
  const answer = useSWR<(TAnswer | TAnswerClients) & { asked: string }, TReportError>(
    canView ? `${ANSWERS_KEY}_ONE_${workspaceSlug}_${key}_${asked}` : null,
    async () => ({ ...(await answersService.answer(workspaceSlug, key, { ...params, ...reader })), asked }),
    { ...ANSWER_ONCE, keepPreviousData: true }
  );
  return {
    ...answer,
    /** These numbers belong to what was asked before */
    isOld: Boolean(answer.data && answer.data.asked !== asked),
  };
};

/** Gets a part of what a number is made of. */
export type TLoadRecords = (page: { limit: number; offset: number }) => Promise<TAnswerRecords>;

/** What a number is made of, in parts. Works for every list that answers the same way. */
export const useNumberRecords = (key: string, load: TLoadRecords) => {
  const { data, error, size, setSize, mutate } = useSWRInfinite<TAnswerRecords, TReportError>(
    (index: number) => [ANSWERS_KEY, "RECORDS", key, index] as const,
    ([, , , index]: readonly [string, string, string, number]) =>
      load({ limit: PAGE_SIZE, offset: index * PAGE_SIZE }),
    { ...ANSWER_ONCE, revalidateFirstPage: false }
  );
  const [first] = data ?? [];
  return {
    records: first && { ...first, results: data?.flatMap(({ results }) => results) ?? [] },
    error,
    isLoadingMore: size > (data?.length ?? 0) && !error,
    loadMore: () => void setSize(size + 1),
    reload: () => void mutate(),
  };
};

export type { TAnswerNumber };
