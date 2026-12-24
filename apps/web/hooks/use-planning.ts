/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useCallback, useLayoutEffect, useMemo, useRef } from "react";
import type { RefObject } from "react";
import useSWR, { useSWRConfig } from "swr";
// plane imports
import type { TBooking, TPlan, TPlanAnswer, TPlanSpan } from "@plane/types";
import { applyPlanAnswer } from "@plane/utils";
// hooks
import { useIsModuleOn } from "@/hooks/use-modules";
// services
import { PlanningService } from "@/services/planning.service";

const planningService = new PlanningService();

// Everything about the plan shares this start, so a change can refresh all of it
const PLAN_KEY = "PLAN";
/** Hours that are left to plan. They change with every booking. */
export const LEFT_KEY = `${PLAN_KEY}_LEFT`;
const MINUTE = 60 * 1000;

const getPlanKey = (workspaceSlug: string, { first, days }: TPlanSpan) =>
  `${PLAN_KEY}_BOARD_${workspaceSlug}_${first}_${days}`;

/**
 * Who works on what for some days. It looks for changes of others every minute, but never while `isDragging` says that
 * something is being moved, or it would jump away under the pointer.
 */
export const usePlan = (
  workspaceSlug: string,
  span: TPlanSpan,
  options: { canView: boolean; isDragging: RefObject<boolean> }
) => {
  const isPlanningOn = useIsModuleOn(workspaceSlug, "planning");
  return useSWR(
    options.canView && isPlanningOn ? getPlanKey(workspaceSlug, span) : null,
    () => planningService.plan(workspaceSlug, span),
    {
      keepPreviousData: true,
      revalidateOnFocus: true,
      refreshInterval: MINUTE,
      isPaused: () => options.isDragging.current,
    }
  );
};

/** The reader's own two weeks. */
export const useMyPlan = (workspaceSlug: string, first: string) => {
  const isPlanningOn = useIsModuleOn(workspaceSlug, "planning");
  return useSWR(
    isPlanningOn ? `${PLAN_KEY}_MINE_${workspaceSlug}_${first}` : null,
    () => planningService.myPlan(workspaceSlug, first),
    { revalidateOnFocus: true }
  );
};

/** The reader's saved views of the plan. */
export const usePlanViews = (workspaceSlug: string) => {
  const isPlanningOn = useIsModuleOn(workspaceSlug, "planning");
  return useSWR(isPlanningOn ? `${PLAN_KEY}_VIEWS_${workspaceSlug}` : null, () => planningService.views(workspaceSlug));
};

export type TSavePlan = (
  request: (service: PlanningService, span: TPlanSpan) => Promise<TPlanAnswer>,
  /** How the changed bookings will look. They show at once, and go back if it doesn't work. */
  guess?: readonly TBooking[]
) => Promise<TPlanAnswer>;

/** Sends changes of bookings and puts the answer into the plan on screen. */
export const usePlanWriter = (workspaceSlug: string, plan: TPlan | undefined) => {
  const { mutate } = useSWRConfig();
  // The writer stays the same function while the plan changes, or every row would be drawn again
  const latest = useRef(plan);
  useLayoutEffect(() => {
    latest.current = plan;
  }, [plan]);

  return useMemo(() => {
    const getSpan = (): TPlanSpan => ({ first: latest.current?.first ?? "", days: latest.current?.days ?? 0 });

    const reload = () => mutate<TPlan>(getPlanKey(workspaceSlug, getSpan()));

    const save: TSavePlan = async (request, guess) => {
      const span = getSpan();
      const key = getPlanKey(workspaceSlug, span);
      const show = (bookings: readonly TBooking[]) =>
        mutate<TPlan>(
          key,
          (current) =>
            current && applyPlanAnswer(current, { bookings: [...bookings], removed: [], undo: current.undo }),
          { revalidate: false }
        );
      const guessed = new Set(guess?.map(({ id }) => id));
      const before = latest.current?.bookings.filter(({ id }) => guessed.has(id)) ?? [];
      if (guess) void show(guess);
      try {
        const answer = await request(planningService, span);
        await mutate<TPlan>(key, (current) => current && applyPlanAnswer(current, answer), { revalidate: false });
        void mutate((other) => typeof other === "string" && other.startsWith(LEFT_KEY));
        return answer;
      } catch (error) {
        if (guess) await show(before);
        throw error;
      }
    };

    return { save, reload };
  }, [mutate, workspaceSlug]);
};

/** Load everything about the plan again, on every page that shows some of it. */
export const useReloadPlan = () => {
  const { mutate } = useSWRConfig();
  return useCallback(() => mutate((key) => typeof key === "string" && key.startsWith(PLAN_KEY)), [mutate]);
};
