/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useCallback, useEffect, useRef } from "react";
import useSWR, { useSWRConfig } from "swr";
// plane imports
import { EUserPermissions } from "@plane/constants";
import type { TInvoice, TInvoiceProblem } from "@plane/types";
// components
import { today } from "@/components/time-tracking/helper";
// hooks
import { useUserPermissions } from "@/hooks/store/user";
import { useIsModuleOn } from "@/hooks/use-modules";
import { usePagedList } from "@/hooks/use-paged-list";
// services
import type { TInvoiceFilters } from "@/services/invoice.service";
import { InvoiceService } from "@/services/invoice.service";

export const invoiceService = new InvoiceService();

// Shares its start with the time lists, so drafts and amounts follow when someone saves time
export const INVOICE_KEY = "TIME_TRACKING_INVOICES";
const PAGE_SIZE = 50;
const POLL_WHILE_MAILING_MS = 3000;
const NOT_FOUND = 404;

/** What someone may do with invoices. The server decides, and this only hides what would stay empty. */
export const useInvoiceAccess = (workspaceSlug: string) => {
  const { workspaceInfoBySlug } = useUserPermissions();
  const isOn = useIsModuleOn(workspaceSlug, "billing");
  const member = workspaceInfoBySlug(workspaceSlug);
  const role = Number(member?.role ?? 0);
  const isAdmin = role === EUserPermissions.ADMIN;
  const access = role === EUserPermissions.MEMBER ? (member?.money_access ?? "none") : "none";
  return {
    isOn,
    isAdmin,
    /** Sends and credits, and sees every invoice */
    seesAll: isAdmin || access === "all",
    /** At least the invoices of their own budgets */
    canView: isOn && (isAdmin || access !== "none"),
  };
};

/** The newest first. */
export const useInvoices = (workspaceSlug: string, filters: TInvoiceFilters) => {
  const { canView } = useInvoiceAccess(workspaceSlug);
  const { state = "", client = "", budget = "", search = "", from = "", to = "", age = "" } = filters;
  return usePagedList(
    canView ? [INVOICE_KEY, "LIST", workspaceSlug, state, client, budget, search, from, to, age].join("_") : null,
    (offset, limit) =>
      invoiceService.invoices(workspaceSlug, {
        state: state || undefined,
        client: client || undefined,
        budget: budget || undefined,
        search: search || undefined,
        from: from || undefined,
        to: to || undefined,
        age: age || undefined,
        offset,
        limit,
        today: today(),
      }),
    { pageSize: PAGE_SIZE }
  );
};

/** One invoice. It loads again while its emails are on their way. */
export const useInvoice = (workspaceSlug: string, invoiceId: string | undefined) => {
  const { canView } = useInvoiceAccess(workspaceSlug);
  const { mutate: mutateAll } = useSWRConfig();
  const key = `${INVOICE_KEY}_ONE_${invoiceId}_${today()}`;
  const invoice = useSWR<TInvoice, TInvoiceProblem & { status?: number }>(
    canView && invoiceId ? key : null,
    () => invoiceService.invoice(workspaceSlug, invoiceId ?? "", today()),
    {
      revalidateOnFocus: true,
      refreshInterval: (data) =>
        data?.emails.some(({ state }) => state === "waiting" || state === "sending") ? POLL_WHILE_MAILING_MS : 0,
      shouldRetryOnError: (error) => error?.status !== NOT_FOUND,
    }
  );
  const { mutate } = invoice;

  const show = useCallback(
    (data: TInvoice) => {
      void mutate(data, { revalidate: false });
      // Budgets and the lists show the same amounts
      void mutateAll((other) => typeof other === "string" && other.startsWith("TIME_TRACKING") && other !== key);
    },
    [mutate, mutateAll, key]
  );

  return { ...invoice, show, isMissing: invoice.error?.status === NOT_FOUND };
};

export type TInvoiceSaved = { problem?: undefined } | { problem: TInvoiceProblem };

/** A change to a draft. It gets the version that's the newest when its turn comes. */
export type TInvoiceChange = (version: number) => Promise<TInvoice>;

/**
 * Saves changes to a draft one after another, so someone who tabs through the fields never meets their own change.
 * When somebody else was first, the newest version is shown and the caller hears why it wasn't saved.
 */
export const useInvoiceChanges = (invoice: TInvoice | undefined, show: (invoice: TInvoice) => void) => {
  // refs
  const versionRef = useRef(0);
  const queueRef = useRef<Promise<unknown>>(Promise.resolve());

  useEffect(() => {
    if (invoice) versionRef.current = invoice.version;
  }, [invoice]);

  return useCallback(
    (change: TInvoiceChange): Promise<TInvoiceSaved> => {
      const save = async (): Promise<TInvoiceSaved> => {
        try {
          const saved = await change(versionRef.current);
          versionRef.current = saved.version;
          show(saved);
          return {};
        } catch (error) {
          const problem = (error ?? {}) as TInvoiceProblem;
          if (problem.invoice) {
            versionRef.current = problem.invoice.version;
            show(problem.invoice);
          }
          return { problem };
        }
      };
      const saving = queueRef.current.then(save);
      queueRef.current = saving;
      return saving;
    },
    [show]
  );
};

/** What can be billed up to a day, by client. */
export const useReady = (workspaceSlug: string, until: string) => {
  const { canView } = useInvoiceAccess(workspaceSlug);
  return useSWR(
    canView && until ? `${INVOICE_KEY}_READY_${workspaceSlug}_${until}` : null,
    () => invoiceService.ready(workspaceSlug, until, today()),
    { keepPreviousData: true }
  );
};

/** What can be billed for a client or a budget, with the amount of each choice. */
export const useInvoiceChoices = (
  workspaceSlug: string,
  about: { client?: string; budget?: string } | undefined,
  until?: string
) => {
  const { canView } = useInvoiceAccess(workspaceSlug);
  const { client, budget } = about ?? {};
  return useSWR(
    canView && (client || budget)
      ? `${INVOICE_KEY}_CHOICES_${workspaceSlug}_${client ?? ""}_${budget ?? ""}_${until ?? ""}`
      : null,
    () => invoiceService.choices(workspaceSlug, { client, budget, until, today: today() }),
    { keepPreviousData: true }
  );
};
