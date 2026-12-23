/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useLayoutEffect, useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";
// plane imports
import { ConfirmDialog } from "@plane/blocks/dialog";
import { dismissToast, setToast } from "@plane/blocks/toast";
import { useTranslation } from "@plane/i18n";
import type { TBooking, TBookingScope, TPlan, TPlanAnswer, TPlanError, TPlanSpan } from "@plane/types";
// hooks
import { usePlanWriter } from "@/hooks/use-planning";
// services
import type { PlanningService } from "@/services/planning.service";
// local imports
import { RepeatQuestion } from "./repeat-question";

type TQuestion =
  | { kind: "scope"; answer: (scope: TBookingScope | null) => void }
  | { kind: "people"; names: string[]; answer: (isYes: boolean) => void };

type TMessage = { title: string; message?: string; action?: { label: string; onClick: () => void } };

type TChange = {
  /** When it's one of a repeat, someone has to say which ones change. */
  booking?: Pick<TBooking, "series_id">;
  request: (
    service: PlanningService,
    span: TPlanSpan,
    how: { scope: TBookingScope; add_people: boolean }
  ) => Promise<TPlanAnswer>;
  /** How the bookings will look. */
  guess?: readonly TBooking[];
  /** What to say when it worked. Undo comes along with it. */
  done?: (answer: TPlanAnswer) => TMessage;
  /** Someone else was faster, and this is the plan with their change. */
  onNewPlan?: (plan: TPlan) => void;
};

const NEW_PLAN_NEEDED: ReadonlySet<TPlanError["code"]> = new Set(["changed", "gone"]);

const isPlanError = (error: unknown): error is TPlanError => typeof error === "object" && error !== null;

const toPlanError = (error: unknown): TPlanError => (isPlanError(error) ? error : {});

export type TPlanChange = {
  /** Null when it didn't happen, because of an error or a no. The reader already knows why. */
  change: (change: TChange) => Promise<TPlanAnswer | null>;
  undo: (id: string) => Promise<void>;
  reload: () => Promise<TPlan | undefined>;
  /** Shows an error of the plan, and the new plan when someone else was faster. */
  fail: (error: unknown, onNewPlan?: (plan: TPlan) => void) => void;
};

/**
 * Everything that changes bookings goes through here. It asks what has to be asked, shows the change at once, and says
 * how it went.
 */
export const usePlanChange = (
  workspaceSlug: string,
  plan: TPlan | undefined
): { changes: TPlanChange; questions: ReactNode; isAsking: boolean } => {
  // states
  const [question, setQuestion] = useState<TQuestion | null>(null);
  // hooks
  const { save, reload } = usePlanWriter(workspaceSlug, plan);
  const { t } = useTranslation();
  // The functions stay the same, so what they're passed to isn't drawn again
  const translate = useRef(t);
  useLayoutEffect(() => {
    translate.current = t;
  }, [t]);
  const lastToast = useRef<string | null>(null);

  const changes = useMemo((): TPlanChange => {
    const say = (key: string, params?: Record<string, unknown>) => translate.current(key, params);

    const askScope = () =>
      new Promise<TBookingScope | null>((answer) => {
        setQuestion({ kind: "scope", answer });
      }).finally(() => setQuestion(null));

    const askPeople = (names: string[]) =>
      new Promise<boolean>((answer) => {
        setQuestion({ kind: "people", names, answer });
      }).finally(() => setQuestion(null));

    /** One message at a time: with ten quick moves they'd cover the board. */
    const tell = (message: Parameters<typeof setToast>[0]) => {
      if (lastToast.current) dismissToast(lastToast.current);
      lastToast.current = setToast(message);
    };

    const loadNewPlan = async (onNewPlan?: (plan: TPlan) => void) => {
      const newer = await reload();
      if (newer) onNewPlan?.(newer);
    };

    const fail = (error: unknown, onNewPlan?: (plan: TPlan) => void) => {
      const { error: message, code } = toPlanError(error);
      tell({
        type: "error",
        title: say("planning.failed"),
        message: message ?? say("client_portal.common.try_again"),
      });
      if (NEW_PLAN_NEEDED.has(code)) void loadNewPlan(onNewPlan);
    };

    const undo = async (id: string) => {
      try {
        const answer = await save((service, span) => service.undo(workspaceSlug, span, id));
        tell({ type: "success", title: say("planning.undo.done") });
        // Placeholders and people can come back too, and those aren't in the answer
        if (!answer.bookings.length && !answer.removed.length) void reload();
      } catch (error) {
        fail(error);
        void reload();
      }
    };

    const change = async ({ booking, request, guess, done, onNewPlan }: TChange) => {
      const scope = booking?.series_id ? await askScope() : "one";
      if (!scope) return null;
      const send = (add_people: boolean) =>
        save((service, span) => request(service, span, { scope, add_people }), guess);
      try {
        const answer = await send(false).catch(async (error: unknown) => {
          const { code, people } = toPlanError(error);
          if (code !== "adds_people" || !people) throw error;
          if (!(await askPeople(people.map(({ name }) => name)))) return null;
          const added = await send(true);
          // Who's on which project has changed too
          void reload();
          return added;
        });
        if (!answer) return null;
        const message = done?.(answer);
        const { undo: last } = answer;
        if (message)
          tell({
            type: "success",
            title: message.title,
            message: message.message,
            actionItems: [
              ...(last ? [{ label: say("planning.undo.action"), onClick: () => void undo(last.id) }] : []),
              ...(message.action ? [message.action] : []),
            ],
          });
        return answer;
      } catch (error) {
        fail(error, onNewPlan);
        return null;
      }
    };

    return { change, undo, reload, fail };
  }, [reload, save, workspaceSlug]);

  const people = question?.kind === "people" ? question : null;
  const questions = (
    <>
      <RepeatQuestion
        isOpen={question?.kind === "scope"}
        onAnswer={(scope) => question?.kind === "scope" && question.answer(scope)}
      />
      <ConfirmDialog
        isOpen={Boolean(people)}
        variant="primary"
        hideIcon
        title={t("planning.book.adds_title", { names: people?.names.join(", ") ?? "" })}
        content={t("planning.book.adds_about")}
        primaryButtonText={{ default: t("planning.book.adds_confirm") }}
        secondaryButtonText={t("client_portal.common.cancel")}
        isSubmitting={false}
        handleClose={() => people?.answer(false)}
        handleSubmit={() => people?.answer(true)}
      />
    </>
  );

  return { changes, questions, isAsking: Boolean(question) };
};
