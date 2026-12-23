/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import useSWR, { useSWRConfig } from "swr";
// plane imports
import { EUserPermissions, EUserPermissionsLevel } from "@plane/constants";
import type { TReportKey, TReportQuestion, TReportRecords, TReportResult } from "@plane/types";
// components
import { today } from "@/components/time-tracking/helper";
// hooks
import { useUserPermissions, useUserProfile } from "@/hooks/store/user";
import { useIsModuleOn } from "@/hooks/use-modules";
// services
import type { TReportError, TReportReader } from "@/services/reports.service";
import { ReportsService } from "@/services/reports.service";

const reportsService = new ReportsService();

const TEAM = [EUserPermissions.ADMIN, EUserPermissions.MEMBER];
const MONDAY = 1;
// The most rows the server sends at once
const CHUNK = 200;
const ASK_AGAIN_AFTER = 3000;
// Asking again won't make a refused report work, and there's a button for the rest
const ANSWER_ONCE = { shouldRetryOnError: false, revalidateOnFocus: false };

const getOffsets = (limit: number): number[] =>
  Array.from({ length: Math.ceil(limit / CHUNK) }, (_, index) => index * CHUNK);

const getChunk = (limit: number, offset: number) => ({ limit: Math.min(CHUNK, limit - offset), offset });

/** Guests and clients never load reports. */
export const useCanSeeReports = (workspaceSlug: string): boolean => {
  const { allowPermissions } = useUserPermissions();
  const isReportsOn = useIsModuleOn(workspaceSlug, "reports");
  return isReportsOn && allowPermissions(TEAM, EUserPermissionsLevel.WORKSPACE, workspaceSlug);
};

/** The reader's own day and week, which the server can't know. */
export const useReportReader = (): TReportReader => {
  const { data: userProfile } = useUserProfile();
  const day = today();
  const weekStart = userProfile?.start_of_the_week ?? MONDAY;
  return useMemo(() => ({ today: day, week_start: weekStart }), [day, weekStart]);
};

const REPORTS_KEY = "REPORTS";
// They share their start with the time lists, so they follow when someone saves time
const NUMBERS_KEY = "TIME_TRACKING_REPORT";

export const useReports = (
  workspaceSlug: string,
  params: { show?: "all" | "mine" | "unused"; project?: string; limit: number }
) => {
  const canView = useCanSeeReports(workspaceSlug);
  const { show = "all", project = "", limit } = params;
  const list = useSWR(
    canView ? `${REPORTS_KEY}_${workspaceSlug}_${show}_${project}_${limit}` : null,
    async () => {
      const [first, ...rest] = await Promise.all(
        getOffsets(limit).map((offset) =>
          reportsService.list(workspaceSlug, { show, ...getChunk(limit, offset), ...(project ? { project } : {}) })
        )
      );
      return { ...first, results: [first, ...rest].flatMap(({ results }) => results) };
    },
    { keepPreviousData: true, shouldRetryOnError: false }
  );
  return { ...list, canView };
};

/** Every list of reports, after one was made, changed or deleted. */
export const useReloadReports = () => {
  const { mutate } = useSWRConfig();
  return useCallback(
    // The numbers too, because a report's project changes them and isn't part of what they're asked with
    () =>
      mutate(
        (key) => typeof key === "string" && [REPORTS_KEY, NUMBERS_KEY].some((start) => key.startsWith(`${start}_`))
      ),
    [mutate]
  );
};

export const useReport = (workspaceSlug: string, reportId?: string) => {
  const canView = useCanSeeReports(workspaceSlug);
  return useSWR(
    canView && reportId ? `REPORT_${reportId}` : null,
    () => reportsService.retrieve(workspaceSlug, reportId ?? ""),
    // Someone else's change shouldn't take the place of what you're working on
    ANSWER_ONCE
  );
};

/** What a report can be about, and the clients, projects and people to filter by. */
export const useReportSources = (workspaceSlug: string) => {
  const canView = useCanSeeReports(workspaceSlug);
  return useSWR(canView ? `REPORT_SOURCES_${workspaceSlug}` : null, () => reportsService.sources(workspaceSlug), {
    shouldRetryOnError: false,
  });
};

export const useReportSchedule = (workspaceSlug: string, reportId?: string) =>
  useSWR(
    reportId ? `REPORT_SCHEDULE_${reportId}` : null,
    async () => {
      try {
        return await reportsService.schedule(workspaceSlug, reportId ?? "");
      } catch (error) {
        // It isn't sent yet
        if ((error as TReportError).status === 404) return null;
        throw error;
      }
    },
    ANSWER_ONCE
  );

const wait = (milliseconds: number) =>
  new Promise<void>((resolve) => {
    setTimeout(resolve, milliseconds);
  });

type TAnswered<T> = T & { question: string };

/**
 * The numbers of a report. While new ones are on their way the old ones stay, marked as old. A report that takes
 * longer is worked out in the background, and asked for again until it's there.
 */
export const useReportResult = (workspaceSlug: string, question: TReportQuestion | undefined, limit: number) => {
  const reader = useReportReader();
  // states
  const [slowKey, setSlowKey] = useState<string | undefined>();
  // refs
  const wanted = useRef<string | undefined>(undefined);
  // derived values
  const asked = question ? JSON.stringify({ ...question, ...reader }) : undefined;
  const key = asked ? `${NUMBERS_KEY}_RUN_${workspaceSlug}_${limit}_${asked}` : null;

  useEffect(() => {
    wanted.current = key ?? undefined;
    return () => {
      wanted.current = undefined;
    };
  }, [key]);

  const getPart = async (offset: number): Promise<TReportResult> => {
    const ask = async (job?: string): Promise<TReportResult> => {
      const answer = job
        ? await reportsService.jobAnswer(workspaceSlug, job)
        : await reportsService.run(workspaceSlug, { ...question, ...reader, ...getChunk(limit, offset) });
      if (!("job" in answer)) return answer;
      setSlowKey(key ?? undefined);
      await wait(ASK_AGAIN_AFTER);
      // Nobody waits for it anymore
      if (wanted.current !== key) throw new Error("This report was left before its numbers were there");
      return ask(answer.job);
    };
    return ask();
  };

  const result = useSWR<TAnswered<TReportResult>, TReportError>(
    key,
    async () => {
      const [first, ...rest] = await Promise.all(getOffsets(limit).map(getPart));
      setSlowKey(undefined);
      return { ...first, rows: [first, ...rest].flatMap(({ rows }) => rows), question: asked ?? "" };
    },
    { ...ANSWER_ONCE, keepPreviousData: true }
  );
  return {
    ...result,
    /** What the numbers that are there were asked with */
    answered: result.data ? (JSON.parse(result.data.question) as TReportQuestion) : undefined,
    /** These numbers belong to what was asked before */
    isOld: Boolean(result.data && result.data.question !== asked),
    isSlow: Boolean(key && slowKey === key && !result.error),
  };
};

/** The records that add up to a number. */
export const useReportRecords = (
  workspaceSlug: string,
  question: TReportQuestion,
  number: { keys: TReportKey[]; column: string },
  limit: number
) => {
  const reader = useReportReader();
  const data = { ...question, ...reader, ...number };
  return useSWR<TReportRecords, TReportError>(
    `${NUMBERS_KEY}_RECORDS_${workspaceSlug}_${limit}_${JSON.stringify(data)}`,
    async () => {
      const [first, ...rest] = await Promise.all(
        getOffsets(limit).map((offset) =>
          reportsService.records(workspaceSlug, { ...data, ...getChunk(limit, offset) })
        )
      );
      return { ...first, results: [first, ...rest].flatMap(({ results }) => results) };
    },
    { ...ANSWER_ONCE, keepPreviousData: true }
  );
};
