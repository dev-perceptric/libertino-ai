/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useCallback, useEffect, useRef, useState } from "react";
import { omit, omitBy } from "lodash-es";
import { v4 as uuidv4 } from "uuid";
// plane imports
import { useTranslation } from "@plane/i18n";
import type { TTimeWeek } from "@plane/types";
// components
import { getTimeError, isUsedUp, showTimeError } from "@/components/time-tracking/helper";
import { saveNewEntry } from "@/components/time-tracking/save-new-entry";
import { useReadHours } from "@/components/time-tracking/use-read-hours";
// services
import { TimeTrackingService } from "@/services/time-tracking.service";
import { TimeWeeksService } from "@/services/time-weeks.service";
// local imports
import type { TCellPlace } from "./helper";
import { getCell, getCellKey } from "./helper";

const timeTrackingService = new TimeTrackingService();
const timeWeeksService = new TimeWeeksService();

/** What someone typed in a cell, until the server has it. */
export type TCellDraft = {
  place: TCellPlace;
  text: string;
  minutes: number;
  /** "ask": the number could be minutes. "bad": it can't be read. */
  status: "saving" | "saved" | "failed" | "bad" | "ask";
  message?: string;
  /** The line is used up, and time can still go on it after a yes. */
  canGoOn?: boolean;
};

type TDrafts = Readonly<Record<string, TCellDraft>>;

/** The entry behind a cell. Its id is made here, so trying again never saves the hours twice. */
type TKnownEntry = { id: string; isSaved: boolean };

type TParams = {
  workspaceSlug: string;
  week: TTimeWeek;
  /** Whose week it is, when that isn't the reader's. */
  userId?: string;
  showWeek: (week: TTimeWeek) => Promise<unknown>;
};

/**
 * Saves the cells of a week. Each cell has its own queue, so a second value waits for the first. What didn't save
 * stays as it was typed, until someone tries again or changes it.
 */
export const useCellSaver = (params: TParams) => {
  const { workspaceSlug, week, userId, showWeek } = params;
  // states
  const [drafts, setDrafts] = useState<TDrafts>({});
  const [toDelete, setToDelete] = useState<TCellPlace | undefined>();
  const [isTyping, setIsTyping] = useState(false);
  // refs
  const queues = useRef(new Map<string, { turn: number; done: Promise<void> }>());
  const known = useRef(new Map<string, TKnownEntry>());
  const reloads = useRef(0);
  const isGone = useRef(false);
  // hooks
  const { t } = useTranslation();
  const readHours = useReadHours();

  useEffect(() => {
    isGone.current = false;
    return () => {
      isGone.current = true;
    };
  }, []);

  const readWeek = useCallback(
    () => timeWeeksService.week(workspaceSlug, { day: week.first_day, user_id: userId }),
    [workspaceSlug, week.first_day, userId]
  );

  /** Shows the week as it is now. What was saved before that counts from here on. */
  const reload = useCallback(async (): Promise<void> => {
    reloads.current += 1;
    const turn = reloads.current;
    try {
      const data = await readWeek();
      // A later one has more in it
      if (turn !== reloads.current) return;
      await showWeek(data);
      setDrafts((current) => omitBy(current, ({ status }) => status === "saved"));
    } catch (error) {
      // The cells keep what was saved. The next reload takes over
      console.error("The week couldn't be loaded again", error);
    }
  }, [readWeek, showWeek]);

  const setDraft = (key: string, draft: TCellDraft) => setDrafts((current) => ({ ...current, [key]: draft }));
  const dropDraft = (key: string) => setDrafts((current) => omit(current, key));

  const write = async (place: TCellPlace, minutes: number, isConfirmed: boolean) => {
    const key = getCellKey(place);
    const entry = known.current.get(key) ?? { id: uuidv4(), isSaved: false };
    if (!minutes) {
      if (entry.isSaved) await timeTrackingService.deleteEntry(workspaceSlug, entry.id);
      known.current.set(key, { id: uuidv4(), isSaved: false });
      return;
    }
    known.current.set(key, entry);
    const confirmed = isConfirmed ? { is_confirmed: true } : {};
    if (entry.isSaved) await timeTrackingService.updateEntry(workspaceSlug, entry.id, { minutes, ...confirmed });
    else
      await saveNewEntry(workspaceSlug, {
        id: entry.id,
        project_id: place.row.project_id,
        issue_id: place.row.issue_id,
        service_id: place.row.service_id,
        date: place.date,
        minutes,
        note: "",
        is_billable: true,
        ...(userId && { user_id: userId }),
        ...confirmed,
      });
    known.current.set(key, { id: entry.id, isSaved: true });
  };

  const save = (
    place: TCellPlace,
    text: string,
    minutes: number,
    options: { isRetry?: boolean; isConfirmed?: boolean }
  ) => {
    const key = getCellKey(place);
    const before = queues.current.get(key);
    const turn = (before?.turn ?? 0) + 1;
    const draft = { place, text, minutes };
    // Nothing is on its way, so the week says what's there
    if (!before && !options.isRetry) {
      const [entry] = getCell(place)?.entries ?? [];
      known.current.set(key, entry ? { id: entry.id, isSaved: true } : { id: uuidv4(), isSaved: false });
    }

    const run = async () => {
      await before?.done;
      const isLast = () => queues.current.get(key)?.turn === turn;
      try {
        if (options.isRetry) {
          // Nobody knows whether the last try arrived, so look first
          const entry = known.current.get(key);
          const rows = (await readWeek()).rows;
          const ids = rows
            .flatMap(({ cells }) => Object.values(cells).flatMap((cell) => cell.entries))
            .map(({ id }) => id);
          if (entry) known.current.set(key, { id: entry.id, isSaved: ids.includes(entry.id) });
        }
        await write(place, minutes, Boolean(options.isConfirmed));
        if (!isLast()) return;
        queues.current.delete(key);
        setDraft(key, { ...draft, status: "saved" });
        void reload();
      } catch (error) {
        if (!isLast()) return;
        queues.current.delete(key);
        const message = getTimeError(error) ?? t("time_weeks.week.no_connection");
        if (isGone.current) showTimeError(t("time.form.not_saved"), error, message);
        else setDraft(key, { ...draft, status: "failed", message, canGoOn: isUsedUp(error) && error.can_go_on });
      }
    };

    setDraft(key, { ...draft, status: "saving" });
    queues.current.set(key, { turn, done: run() });
  };

  /** Someone left a cell with this in it. */
  const commit = (place: TCellPlace, text: string) => {
    const key = getCellKey(place);
    const draft = drafts[key];
    const read = readHours(text);
    const [entry] = getCell(place)?.entries ?? [];
    const isRetry = draft?.status === "failed";
    const isOnItsWay = draft?.status === "saving" || draft?.status === "saved";
    const current = isOnItsWay ? draft.minutes : (entry?.minutes ?? 0);
    setIsTyping(false);

    if (read.kind === "bad") {
      setDraft(key, { place, text, minutes: 0, status: "bad", message: t("time_weeks.hours.try") });
      return;
    }
    if (read.kind === "ask") {
      const message = t("time_weeks.hours.ask", { minutes: read.minutes });
      setDraft(key, { place, text, minutes: read.minutes, status: "ask", message });
      return;
    }
    const minutes = read.kind === "minutes" ? read.minutes : 0;
    if (minutes === current && !isRetry) {
      if (!isOnItsWay) dropDraft(key);
      return;
    }
    if (!minutes && entry?.note) {
      setToDelete(place);
      return;
    }
    save(place, text, minutes, { isRetry });
  };

  /** Try a cell again, take the number as minutes, or put it on a line that's used up. */
  const goOn = ({ place, text, minutes, canGoOn, status }: TCellDraft) =>
    save(place, text, minutes, { isRetry: status === "failed", isConfirmed: canGoOn });

  const statuses = Object.values(drafts).map(({ status }) => status);

  return {
    drafts,
    commit,
    goOn,
    reload,
    /** Escape: the cell shows what the server has again. */
    dropDraft: (place: TCellPlace) => {
      setIsTyping(false);
      if (drafts[getCellKey(place)]?.status !== "saving") dropDraft(getCellKey(place));
    },
    setIsTyping,
    /** A cell with a note asks before its hours are gone. */
    toDelete,
    answerDelete: (isSure: boolean) => {
      if (isSure && toDelete) save(toDelete, "", 0, {});
      setToDelete(undefined);
    },
    hasUnsaved: isTyping || statuses.some((status) => status !== "saved"),
  };
};

export type TCellSaver = ReturnType<typeof useCellSaver>;
