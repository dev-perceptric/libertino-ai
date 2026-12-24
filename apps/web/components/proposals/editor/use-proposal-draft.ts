/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useCallback, useEffect, useRef, useState } from "react";
// plane imports
import { useTranslation } from "@plane/i18n";
import type { TProposal, TProposalPayload, TProposalProblem } from "@plane/types";
// hooks
import { proposalService } from "@/hooks/use-proposals";

const SAVE_AFTER_MS = 1000;

type TChanges = Partial<TProposalPayload>;

export type TSaveState =
  | { status: "idle" | "saving" | "saved" }
  /** What was typed is still here. `field` is what the server didn't like, if that was it. */
  | { status: "failed"; message?: string; field?: string }
  /** Someone else changed it or sent it, so saving would undo their work. */
  | { status: "conflict"; message: string };

export type TProposalDraft = {
  /** What's on screen: the last saved version with everything that was typed since */
  proposal: TProposal;
  state: TSaveState;
  /** Goes up when the texts have to be read again, because they came from someone else */
  epoch: number;
  change: (data: TChanges | ((current: TProposal) => TChanges)) => void;
  /** Saves right now. False when that didn't work. */
  flush: () => Promise<boolean>;
  loadTheirs: () => Promise<void>;
};

type TArgs = {
  workspaceSlug: string;
  proposal: TProposal;
  /** Puts what the server answered on the page */
  onSaved: (proposal: TProposal) => void;
  /** Gets the newest version from the server */
  onReload: () => Promise<TProposal | undefined>;
};

const without = (pending: TChanges, sent: TChanges): TChanges =>
  Object.fromEntries(
    // Something typed while it was saving is newer than what was sent
    Object.entries(pending).filter(([key, value]) => sent[key as keyof TChanges] !== value)
  );

/** Saves a draft by itself, a second after the last change. What isn't saved never goes away by itself. */
export const useProposalDraft = ({ workspaceSlug, proposal: saved, onSaved, onReload }: TArgs): TProposalDraft => {
  // states
  const [pending, setPending] = useState<TChanges>({});
  const [state, setState] = useState<TSaveState>({ status: "idle" });
  const [epoch, setEpoch] = useState(0);
  // refs
  const pendingRef = useRef<TChanges>({});
  const savedRef = useRef(saved);
  const timerRef = useRef<ReturnType<typeof setTimeout>>(undefined);
  const runningRef = useRef<Promise<boolean> | undefined>(undefined);
  const isBlockedRef = useRef(false);
  // hooks
  const { t } = useTranslation();

  const keep = useCallback((changes: TChanges): void => {
    pendingRef.current = changes;
    setPending(changes);
  }, []);

  const hasPending = (): boolean => Object.keys(pendingRef.current).length > 0;

  // A newer version came in on its own. With nothing typed it simply shows, else saving finds out that they differ
  useEffect(() => {
    if (saved.revision === savedRef.current.revision) {
      savedRef.current = saved;
      return;
    }
    if (hasPending() || runningRef.current) return;
    savedRef.current = saved;
    setEpoch((current) => current + 1);
  }, [saved]);

  const save = useCallback(async (): Promise<boolean> => {
    if (isBlockedRef.current) return false;
    if (!Object.keys(pendingRef.current).length) return true;
    const sent = pendingRef.current;
    setState({ status: "saving" });
    try {
      const answer = await proposalService.update(workspaceSlug, savedRef.current.id, {
        ...sent,
        revision: savedRef.current.revision,
      });
      savedRef.current = answer;
      keep(without(pendingRef.current, sent));
      onSaved(answer);
      setState({ status: "saved" });
      return true;
    } catch (problem) {
      const { code, error, field } = (problem ?? {}) as TProposalProblem;
      if (code === "changed" || code === "sent") {
        isBlockedRef.current = true;
        setState({ status: "conflict", message: code === "sent" && error ? error : t("proposals.editor.changed") });
      } else setState({ status: "failed", message: error, field });
      return false;
    }
  }, [workspaceSlug, keep, onSaved, t]);

  const flush = useCallback(async (): Promise<boolean> => {
    clearTimeout(timerRef.current);
    // One at a time: each save needs the number the one before it answered with
    if (runningRef.current) await runningRef.current;
    const running = save();
    runningRef.current = running;
    const isSaved = await running;
    if (runningRef.current === running) runningRef.current = undefined;
    return isSaved;
  }, [save]);

  const change = useCallback<TProposalDraft["change"]>(
    (data) => {
      const current = { ...savedRef.current, ...pendingRef.current };
      keep({ ...pendingRef.current, ...(typeof data === "function" ? data(current) : data) });
      if (isBlockedRef.current) return;
      clearTimeout(timerRef.current);
      timerRef.current = setTimeout(() => void flush(), SAVE_AFTER_MS);
    },
    [keep, flush]
  );

  const loadTheirs = async (): Promise<void> => {
    const theirs = await onReload();
    if (!theirs) return;
    clearTimeout(timerRef.current);
    savedRef.current = theirs;
    isBlockedRef.current = false;
    keep({});
    setState({ status: "idle" });
    setEpoch((current) => current + 1);
  };

  // Leaving the page saves the last second of typing
  const flushRef = useRef(flush);
  useEffect(() => {
    flushRef.current = flush;
  }, [flush]);
  useEffect(
    () => () => {
      if (Object.keys(pendingRef.current).length) void flushRef.current();
    },
    []
  );

  const isUnsaved = Object.keys(pending).length > 0;
  useEffect(() => {
    if (!isUnsaved) return;
    const warn = (event: BeforeUnloadEvent): void => event.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [isUnsaved]);

  // From the first letter on it isn't saved anymore, so it stops saying that it is
  const isWaiting = isUnsaved && (state.status === "saved" || state.status === "idle");
  const shown: TSaveState = isWaiting ? { status: "saving" } : state;

  return { proposal: { ...saved, ...pending }, state: shown, epoch, change, flush, loadTheirs };
};
