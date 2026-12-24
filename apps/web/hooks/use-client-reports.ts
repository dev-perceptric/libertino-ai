/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useCallback, useEffect, useRef, useState } from "react";
import useSWR, { useSWRConfig } from "swr";
// plane imports
import { EUserPermissions, EUserPermissionsLevel } from "@plane/constants";
import type { TClientReport, TClientReportChange, TClientReportList, TClientReportState } from "@plane/types";
// hooks
import { useUserPermissions } from "@/hooks/store/user";
import { useMoneyAccess } from "@/hooks/use-money-access";
import { useCanSeeReports } from "@/hooks/use-reports";
// services
import type { TClientReportProblem } from "@/services/client-reports.service";
import { ClientReportsService } from "@/services/client-reports.service";

export const clientReportsService = new ClientReportsService();

const REPORTS_KEY = "CLIENT_REPORTS";
// What a draft shows is worked out from hours, so it follows when someone saves time
const REPORT_KEY = "TIME_TRACKING_CLIENT_REPORT";
const PAGE_SIZE = 50;
const ANSWERED = new Set([403, 404]);
const ASK_FOR_PDF_EVERY = 4000;
/** After that nobody is making them anymore, and the download makes one instead. The server says the same. */
const STILL_MAKING_PDF = 10 * 60 * 1000;

/** Who makes reports for clients. The server decides, and this only hides what would stay empty. */
export const useCanMakeClientReports = (workspaceSlug: string): boolean => {
  const canSeeReports = useCanSeeReports(workspaceSlug);
  const { seesSome } = useMoneyAccess(workspaceSlug);
  return canSeeReports && seesSome;
};

/** The newest period first, with the clients this person can make one for. */
export const useClientReports = (
  workspaceSlug: string,
  filters: { client?: string; state?: TClientReportState },
  pages: number
) => {
  const canView = useCanMakeClientReports(workspaceSlug);
  const { client, state } = filters;
  const list = useSWR<TClientReportList, TClientReportProblem>(
    canView ? [REPORTS_KEY, workspaceSlug, client ?? "", state ?? "", pages].join("_") : null,
    async () => {
      const parts = await Promise.all(
        Array.from({ length: pages }, (_, index) =>
          clientReportsService.list(workspaceSlug, { client, state, limit: PAGE_SIZE, offset: index * PAGE_SIZE })
        )
      );
      const [first] = parts;
      return {
        total: first?.total ?? 0,
        can_make: first?.can_make ?? [],
        results: parts.flatMap(({ results }) => results),
      };
    },
    { keepPreviousData: true }
  );
  return { ...list, canView };
};

/** Every list of client reports, after one was made, published or deleted. */
export const useReloadClientReports = () => {
  const { mutate } = useSWRConfig();
  return useCallback(() => mutate((key) => typeof key === "string" && key.startsWith(REPORTS_KEY)), [mutate]);
};

/** The files of a report that just went out are on their way. */
export const isMakingPdf = ({ has_pdf: hasPdf, published_at: at }: Pick<TClientReport, "has_pdf" | "published_at">) =>
  !hasPdf && Boolean(at) && Date.now() - new Date(at ?? 0).getTime() < STILL_MAKING_PDF;

export const useClientReport = (workspaceSlug: string, reportId: string) => {
  const canView = useCanMakeClientReports(workspaceSlug);
  const report = useSWR<TClientReport, TClientReportProblem>(
    canView ? `${REPORT_KEY}_${reportId}` : null,
    () => clientReportsService.retrieve(workspaceSlug, reportId),
    {
      revalidateOnFocus: true,
      shouldRetryOnError: (problem) => !ANSWERED.has(problem?.status ?? 0),
      // The files are made right after publishing
      refreshInterval: (data) => (data && isMakingPdf(data) ? ASK_FOR_PDF_EVERY : 0),
    }
  );
  const { mutate } = report;
  const show = useCallback((data: TClientReport) => void mutate(data, { revalidate: false }), [mutate]);
  return { ...report, canView, show, isMissing: report.error?.status === 404 };
};

/**
 * Saves changes to a draft one after another, so someone who hides three things in a row never meets their own change.
 * When somebody else was first, the newest version is shown and the caller hears why it wasn't saved.
 */
export const useClientReportChanges = (
  workspaceSlug: string,
  report: TClientReport | undefined,
  show: (report: TClientReport) => void
) => {
  // states
  const [waiting, setWaiting] = useState(0);
  // refs
  const editRef = useRef(0);
  const queueRef = useRef<Promise<unknown>>(Promise.resolve());
  // derived values
  const reportId = report?.id ?? "";

  useEffect(() => {
    // It only goes up, so what's on screen can't take back what was just saved
    if (report) editRef.current = Math.max(editRef.current, report.edit);
  }, [report]);

  const save = useCallback(
    (change: TClientReportChange): Promise<TClientReportProblem | undefined> => {
      const send = async (): Promise<TClientReportProblem | undefined> => {
        try {
          const saved = await clientReportsService.update(workspaceSlug, reportId, editRef.current, change);
          editRef.current = saved.edit;
          show(saved);
          return undefined;
        } catch (error) {
          const problem = (error ?? {}) as TClientReportProblem;
          if (problem.report) {
            editRef.current = problem.report.edit;
            show(problem.report);
          }
          return problem;
        } finally {
          setWaiting((count) => count - 1);
        }
      };
      setWaiting((count) => count + 1);
      const saving = queueRef.current.then(send);
      queueRef.current = saving;
      return saving;
    },
    [workspaceSlug, reportId, show]
  );

  return {
    save,
    isSaving: waiting > 0,
    /** Once everything that was changed is saved: the version it has now. */
    getEdit: async (): Promise<number> => {
      await queueRef.current;
      return editRef.current;
    },
  };
};

/** Whether a client's draft makes itself each month. Only admins decide that. */
export const useClientReportSettings = (workspaceSlug: string, clientId: string) => {
  const canView = useCanSeeReports(workspaceSlug);
  const { allowPermissions } = useUserPermissions();
  const isAdmin = allowPermissions([EUserPermissions.ADMIN], EUserPermissionsLevel.WORKSPACE, workspaceSlug);
  return useSWR(canView && isAdmin ? `CLIENT_REPORT_SETTINGS_${clientId}` : null, () =>
    clientReportsService.settings(workspaceSlug, clientId)
  );
};
