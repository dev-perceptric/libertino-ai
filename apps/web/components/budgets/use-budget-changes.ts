/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useCallback, useRef, useState } from "react";
// plane imports
import { useTranslation } from "@plane/i18n";
import type {
  TAppliesFrom,
  TBudgetDetail,
  TBudgetLine,
  TBudgetLineConflict,
  TBudgetLinePayload,
  TEvery,
} from "@plane/types";
// components
import { showTimeError } from "@/components/time-tracking/helper";
// services
import type { TBudgetReader } from "@/services/budget.service";
import { BudgetService } from "@/services/budget.service";
// local imports
import type { TPeriodDates } from "./retainer/period-name";
import { getPeriodOf } from "./retainer/period-name";
import type { TFeeChange } from "./retainer/terms";
import { getFeeChange, getMonthsToChange, hasTerms } from "./retainer/terms";

const budgetService = new BudgetService();

/** `failed` keeps what someone typed on screen. `cancelled` means they went back at a question, so a form stays open.
 * With `dropped` there's nothing left to save: they kept what someone else wrote, or the line is gone. */
export type TSaveResult = "saved" | "cancelled" | "dropped" | "failed";

type TYesOrNo =
  | { kind: "changed"; name: string; yours: string; theirs: string }
  | { kind: "price_change"; minutes: number; before: string; after: string }
  | ({ kind: "fee_change"; period: TPeriodDates; every: TEvery } & TFeeChange);

/** In a retainer: which month a change starts in. Without `next` it goes on after a pause. */
type TFromWhen = { kind: "from_when"; current: TPeriodDates; next?: string; every: TEvery; fee?: TFeeChange };

/** Something to decide before a line can be saved. */
export type TLineQuestion =
  | (TYesOrNo & { answer: (goesOn: boolean) => void })
  | (TFromWhen & { answer: (appliesFrom: TAppliesFrom | undefined) => void });

/** The line with the terms of its next month, which is where most changes go. */
export const withUpcoming = (line: TBudgetLine): TBudgetLine => ({ ...line, ...line.upcoming });

type TRequest = (params: TBudgetReader) => Promise<TBudgetDetail>;

/** Saves changes to one budget, one after another, and shows the budget the server answers with. */
export const useBudgetChanges = (
  workspaceSlug: string,
  budgetId: string,
  reader: TBudgetReader,
  show: (data: TBudgetDetail) => void,
  budget: TBudgetDetail | undefined
) => {
  // states
  const [question, setQuestion] = useState<TLineQuestion>();
  // refs
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  // How my own saves moved the version of a line on, so I never conflict with myself
  const ownSteps = useRef(new Map<string, number>());
  // hooks
  const { t } = useTranslation();

  const enqueue = useCallback(
    (request: TRequest) => {
      const result = queue.current.then(async () => {
        const data = await request(reader);
        show(data);
        return data;
      });
      queue.current = result.catch(() => undefined);
      return result;
    },
    [reader, show]
  );

  /** Answers with the changed budget, or nothing when it didn't work. The reason is on screen then. */
  const run = useCallback(
    async (request: TRequest) => {
      try {
        return await enqueue(request);
      } catch (error) {
        showTimeError(t("budgets.failed"), error, t("client_portal.common.try_again"));
        return undefined;
      }
    },
    [enqueue, t]
  );

  const ask = useCallback(
    (details: TYesOrNo) =>
      new Promise<boolean>((resolve) => {
        setQuestion({
          ...details,
          answer: (goesOn: boolean) => {
            setQuestion(undefined);
            resolve(goesOn);
          },
        });
      }),
    []
  );

  /** Which month of a retainer a change starts in. Only asks when there are two to choose from. */
  const askFromWhen = useCallback(
    (fee?: TFeeChange) => {
      const months = budget && getMonthsToChange(budget, reader.today);
      if (!budget?.every || !months) return Promise.resolve<TAppliesFrom>("next");
      if (months.isLast) return Promise.resolve<TAppliesFrom>("current");
      const { current, next } = months;
      const every = budget.every;
      return new Promise<TAppliesFrom | undefined>((resolve) => {
        setQuestion({
          kind: "from_when",
          current,
          next,
          every,
          fee,
          answer: (appliesFrom) => {
            setQuestion(undefined);
            resolve(appliesFrom);
          },
        });
      });
    },
    [budget, reader.today]
  );

  /** `seen` is the line as this person saw it when they started typing. `getText` says what they changed in words. */
  const saveLine = useCallback(
    async (
      seen: TBudgetLine,
      change: Partial<TBudgetLinePayload>,
      getText: (line: TBudgetLine) => string
    ): Promise<TSaveResult> => {
      const steps = ownSteps.current;
      let base = seen;
      let isConfirmed = false;
      const isRetainer = budget?.kind === "retainer";
      // Another way to bill has no month of its own. It's for the whole line, so its price is too
      const isWholeLine = "billing" in change || "unit" in change;
      const fee = isRetainer ? getFeeChange(budget, seen, change) : undefined;
      let appliesFrom: TAppliesFrom | undefined = isWholeLine ? "current" : "next";
      // A line that comes back can also wait for the next month, unless it's still in this one
      const isBack = change.is_closed === false && !seen.month;
      if (isRetainer && !isWholeLine && (hasTerms(change) || isBack)) appliesFrom = await askFromWhen(fee);
      if (!appliesFrom) return "cancelled";

      const send = () =>
        enqueue(async (params) => {
          let version = base.version;
          for (let next = steps.get(`${seen.id}:${version}`); next; next = steps.get(`${seen.id}:${version}`))
            version = next;
          const data = { ...change, version, is_confirmed: isConfirmed, applies_from: appliesFrom };
          const answer = await budgetService.updateLine(workspaceSlug, budgetId, seen.id, data, params);
          const saved = answer.lines.find(({ id }) => id === seen.id);
          if (saved) steps.set(`${seen.id}:${version}`, saved.version);
          return answer;
        });
      const askAboutPrice = ({ minutes, before, after }: Extract<TBudgetLineConflict, { code: "price_change" }>) => {
        if (!budget?.every) return ask({ kind: "price_change", minutes, before, after });
        // They read these amounts when they picked this month
        if (fee && fee.before === before && fee.after === after) return Promise.resolve(true);
        const period = getPeriodOf(reader.today, budget.every);
        return ask({ kind: "fee_change", period, every: budget.every, before, after });
      };

      // Each round needs the answer of the one before
      /* eslint-disable no-await-in-loop */
      for (;;) {
        try {
          await send();
          return "saved";
        } catch (error) {
          const conflict = error as TBudgetLineConflict | undefined;
          if (conflict?.code === "changed") {
            show(conflict.budget);
            const latest = conflict.budget.lines.find(({ id }) => id === seen.id);
            if (!latest) return "dropped";
            const theirs = getText(withUpcoming(latest));
            // They changed something else on this line, so both can stay
            const isSame = theirs === getText(withUpcoming(base));
            const yours = getText({ ...latest, ...change } as TBudgetLine);
            if (!isSame && !(await ask({ kind: "changed", name: conflict.changed_by, yours, theirs })))
              return "dropped";
            base = latest;
            isConfirmed = false;
          } else if (conflict?.code === "price_change") {
            if (!(await askAboutPrice(conflict))) return "cancelled";
            isConfirmed = true;
          } else {
            showTimeError(t("budgets.failed"), error, t("client_portal.common.try_again"));
            return "failed";
          }
        }
      }
      /* eslint-enable no-await-in-loop */
    },
    [enqueue, show, workspaceSlug, budgetId, t, budget, reader.today, ask, askFromWhen]
  );

  return { run, saveLine, askFromWhen, question };
};

export type TBudgetChanges = ReturnType<typeof useBudgetChanges>;
