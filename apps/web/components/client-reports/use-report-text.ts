/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useCallback, useEffect, useRef, useState } from "react";
// plane imports
import type { TClientReportChange } from "@plane/types";
// services
import type { TClientReportProblem } from "@/services/client-reports.service";

const PAUSE = 1000;
/** Where someone picks between their own words and a colleague's */
export const CONFLICT_ID = "report-words-conflict";

type TSave = (change: TClientReportChange) => Promise<TClientReportProblem | undefined>;

/**
 * The words on top of a draft. They save by themselves after a pause, and what someone types is never lost: when a
 * colleague changed the words too, both are kept until one is picked.
 */
export const useReportText = (saved: string, save: TSave, onFail: (problem: TClientReportProblem) => void) => {
  // states
  const [typed, setTyped] = useState<string>();
  const [theirs, setTheirs] = useState<string>();
  // refs
  const typedRef = useRef<string>(undefined);
  /** What's on the server, as far as this field knows */
  const knownRef = useRef(saved);
  const sentRef = useRef<string>(undefined);
  /** The same as `theirs`, for a save that was planned before it came in */
  const theirsRef = useRef<string>(undefined);
  const timerRef = useRef<ReturnType<typeof setTimeout>>(undefined);
  // derived values
  const isDirty = typed !== undefined && typed.trim() !== saved.trim();

  const showTheirs = useCallback((text?: string) => {
    theirsRef.current = text;
    setTheirs(text);
  }, []);

  useEffect(() => {
    if (typedRef.current === undefined) {
      knownRef.current = saved;
      return;
    }
    // The page loaded again, and a colleague wrote something while this was typed
    const mine = new Set([knownRef.current, sentRef.current, typedRef.current].map((text) => text?.trim()));
    if (!mine.has(saved.trim())) showTheirs(saved);
  }, [saved, showTheirs]);

  const send = async (text: string): Promise<boolean> => {
    const known = knownRef.current;
    sentRef.current = text;
    let problem = await save({ text });
    // Someone hid an item in the meantime, which has nothing to do with the words
    if (problem?.code === "changed" && problem.report?.text === known) problem = await save({ text });
    if (!problem) {
      knownRef.current = text.trim();
      showTheirs(undefined);
      return true;
    }
    if (problem.code === "changed" && problem.report) showTheirs(problem.report.text);
    else onFail(problem);
    return false;
  };

  /** Saves what's typed now. Says whether everything is on the server. */
  const flush = async (): Promise<boolean> => {
    clearTimeout(timerRef.current);
    const text = typedRef.current;
    if (text === undefined || text.trim() === knownRef.current.trim()) return true;
    if (theirsRef.current !== undefined) return false;
    return send(text);
  };

  const change = (text: string) => {
    typedRef.current = text;
    setTyped(text);
    clearTimeout(timerRef.current);
    timerRef.current = setTimeout(() => void flush(), PAUSE);
  };

  const forget = useCallback(() => {
    typedRef.current = undefined;
    setTyped(undefined);
    showTheirs(undefined);
  }, [showTheirs]);

  /** When someone leaves the field. From then on it shows what's saved, also what a colleague writes. */
  const leave = async () => {
    const text = typedRef.current;
    if ((await flush()) && typedRef.current === text) forget();
  };

  useEffect(() => () => clearTimeout(timerRef.current), []);

  useEffect(() => {
    if (!isDirty) return undefined;
    const ask = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", ask);
    return () => window.removeEventListener("beforeunload", ask);
  }, [isDirty]);

  return {
    text: typed ?? saved,
    isDirty,
    /** What a colleague wrote while this was typed */
    theirs,
    change,
    flush,
    leave,
    takeTheirs: () => {
      if (theirs !== undefined) knownRef.current = theirs;
      forget();
    },
    keepMine: () => {
      if (typedRef.current !== undefined) void send(typedRef.current);
    },
  };
};

export type TReportText = ReturnType<typeof useReportText>;
