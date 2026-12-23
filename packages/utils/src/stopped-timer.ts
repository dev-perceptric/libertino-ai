/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

const MINUTE = 60 * 1000;

/** Enough of a timer to work out its hours again when it really stopped earlier. */
export type TForgottenTimer = {
  /** Without the stretch since `runningSince` */
  secondsBefore: number;
  runningSince: string;
};

/** The first time the clock said this after the timer started. That can be the day after. */
const firstAfter = (since: Date, time: string): Date => {
  const [hours, minutes] = time.split(":").map(Number);
  const stopped = new Date(since);
  stopped.setHours(hours ?? 0, minutes ?? 0, 0, 0);
  // The clock has no seconds, so the minute it started in counts too
  if (stopped.getTime() <= since.getTime() - MINUTE) stopped.setDate(stopped.getDate() + 1);
  return stopped;
};

/** When a timer stopped if the clock said `time`, such as "17:30", and its minutes. Undefined when that's to come. */
export const readStoppedAt = (
  timer: TForgottenTimer,
  time: string,
  now: Date = new Date()
): { minutes: number; stoppedAt: Date } | undefined => {
  const since = new Date(timer.runningSince);
  const stoppedAt = firstAfter(since, time);
  if (stoppedAt > now) return undefined;
  const minutes = Math.round((timer.secondsBefore * 1000 + stoppedAt.getTime() - since.getTime()) / MINUTE);
  return { minutes: Math.max(1, minutes), stoppedAt };
};
