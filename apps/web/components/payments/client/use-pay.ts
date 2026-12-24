/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useCallback, useEffect, useRef, useState } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import useSWR from "swr";
// plane imports
import { useTranslation } from "@plane/i18n";
import type { TClientPay } from "@plane/types";
// services
import type { TInvoiceSource } from "@/services/client-portal/portal-invoice.service";
import { PortalInvoiceService } from "@/services/client-portal/portal-invoice.service";

const portalInvoiceService = new PortalInvoiceService();

const LOOK_EVERY_MS = 2000;
const MOST_LOOKS = 5;

type TPayProblem = { error?: string; status?: number } | undefined;

/** What tells one payment page from another in this browser. */
const getName = (source: TInvoiceSource): string => `PAYING_${source.token ?? source.invoiceId}`;

/** Opens the payment page in this tab. The button stays busy until it's there. */
export const useStartPay = (source: TInvoiceSource) => {
  // states
  const [isOpening, setIsOpening] = useState(false);
  // hooks
  const { t } = useTranslation();

  // Back in the browser shows this page as it was, with a button that's still busy
  useEffect(() => {
    const handleShow = (e: PageTransitionEvent) => {
      if (e.persisted) setIsOpening(false);
    };
    window.addEventListener("pageshow", handleShow);
    return () => window.removeEventListener("pageshow", handleShow);
  }, []);

  /** Gives back what went wrong. `paidBefore` tells later whether something new came in. */
  const start = async (paidBefore: number, amount?: string): Promise<string | undefined> => {
    setIsOpening(true);
    try {
      const { url } = await portalInvoiceService.pay(source, amount);
      sessionStorage.setItem(getName(source), String(paidBefore));
      window.location.assign(url);
      return undefined;
    } catch (problem) {
      setIsOpening(false);
      return (problem as TPayProblem)?.error ?? t("client_portal.common.try_again");
    }
  };

  return { isOpening, start };
};

/** Anything that's different because of the page they come back from. */
const hasNews = ({ why_not, on_its_way, paid, failed }: TClientPay, paidBefore: number | undefined): boolean =>
  why_not === "paid" ||
  Boolean(on_its_way) ||
  Boolean(failed) ||
  (paidBefore !== undefined && paid.length > paidBefore);

export type TPayWait = "checking" | "waiting" | "arrived" | undefined;

/** What this client can pay. Back from the payment page, it looks a few times until the payment is there. */
export const usePay = (source: TInvoiceSource, isInvoice: boolean, onArrived: () => void) => {
  // states
  const [wait, setWait] = useState<TPayWait>();
  // refs
  const isHandled = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const isGone = useRef(false);
  // router
  const router = useRouter();
  const pathname = usePathname();
  const isBack = useSearchParams().has("returned");
  // hooks
  const preview = source.token === undefined ? source.preview : undefined;
  const state = useSWR<TClientPay, TPayProblem>(
    isInvoice && !isBack ? `PORTAL_PAY_${getName(source)}_${preview ?? ""}` : null,
    () => portalInvoiceService.payState(source)
  );
  const { mutate } = state;

  const look = useCallback(
    async (turn: number, paidBefore: number | undefined): Promise<void> => {
      let found: TClientPay | undefined;
      try {
        found = await portalInvoiceService.payState(source, true);
      } catch {
        // The next look can still work
      }
      // They went to another page, which this shouldn't take them away from
      if (isGone.current) return;
      const isThere = found && hasNews(found, paidBefore);
      if (!isThere && turn < MOST_LOOKS) {
        timer.current = setTimeout(() => void look(turn + 1, paidBefore), LOOK_EVERY_MS);
        return;
      }
      setWait(isThere ? "arrived" : "waiting");
      // Without this, reloading the page would check all over again
      router.replace(pathname);
      onArrived();
      void mutate();
    },
    [source, router, pathname, mutate, onArrived]
  );

  useEffect(() => {
    if (!isBack || isHandled.current) return;
    isHandled.current = true;
    const stored = sessionStorage.getItem(getName(source));
    sessionStorage.removeItem(getName(source));
    setWait("checking");
    void look(1, stored === null ? undefined : Number(stored));
  }, [isBack, source, look]);

  useEffect(() => {
    isGone.current = false;
    return () => {
      isGone.current = true;
      clearTimeout(timer.current);
    };
  }, []);

  return { ...state, wait };
};
