/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useCallback, useRef, useState } from "react";
// plane imports
import { useTranslation } from "@plane/i18n";
import type { TBudgetDetail, TBudgetLine, TBudgetLineConflict, TBudgetLinePayload } from "@plane/types";
// components
import { showTimeError } from "@/components/time-tracking/helper";
// services
import type { TBudgetReader } from "@/services/budget.service";
import { BudgetService } from "@/services/budget.service";

const budgetService = new BudgetService();

/** `failed` keeps what someone typed on screen. `dropped` means they chose to leave the line as it is. */
export type TSaveResult = "saved" | "dropped" | "failed";

/** Something to decide before a line can be saved. */
export type TLineQuestion = { answer: (goesOn: boolean) => void } & (
  | { kind: "changed"; name: string; yours: string; theirs: string }
  | { kind: "price_change"; minutes: number; before: string; after: string }
);

type TRequest = (params: TBudgetReader) => Promise<TBudgetDetail>;

/** Saves changes to one budget, one after another, and shows the budget the server answers with. */
export const useBudgetChanges = (
  workspaceSlug: string,
  budgetId: string,
  reader: TBudgetReader,
  show: (data: TBudgetDetail) => void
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

      const send = () =>
        enqueue(async (params) => {
          let version = base.version;
          for (let next = steps.get(`${seen.id}:${version}`); next; next = steps.get(`${seen.id}:${version}`))
            version = next;
          const data = { ...change, version, is_confirmed: isConfirmed };
          const budget = await budgetService.updateLine(workspaceSlug, budgetId, seen.id, data, params);
          const saved = budget.lines.find(({ id }) => id === seen.id);
          if (saved) steps.set(`${seen.id}:${version}`, saved.version);
          return budget;
        });
      const ask = (
        details:
          | Omit<Extract<TLineQuestion, { kind: "changed" }>, "answer">
          | Omit<Extract<TLineQuestion, { kind: "price_change" }>, "answer">
      ) =>
        new Promise<boolean>((resolve) => {
          setQuestion({
            ...details,
            answer: (goesOn) => {
              setQuestion(undefined);
              resolve(goesOn);
            },
          });
        });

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
            const theirs = getText(latest);
            // They changed something else on this line, so both can stay
            const isSame = theirs === getText(base);
            const yours = getText({ ...latest, ...change } as TBudgetLine);
            if (!isSame && !(await ask({ kind: "changed", name: conflict.changed_by, yours, theirs })))
              return "dropped";
            base = latest;
            isConfirmed = false;
          } else if (conflict?.code === "price_change") {
            const { minutes, before, after } = conflict;
            if (!(await ask({ kind: "price_change", minutes, before, after }))) return "dropped";
            isConfirmed = true;
          } else {
            showTimeError(t("budgets.failed"), error, t("client_portal.common.try_again"));
            return "failed";
          }
        }
      }
      /* eslint-enable no-await-in-loop */
    },
    [enqueue, show, workspaceSlug, budgetId, t]
  );

  return { run, saveLine, question };
};

export type TBudgetChanges = ReturnType<typeof useBudgetChanges>;
