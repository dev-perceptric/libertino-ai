/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useState } from "react";
// plane imports
import type { TTimeOffKind, TTimeOffPreviewParams, TTimeOffRequest } from "@plane/types";

/** How much of one day it is. "hours" is only for kinds in hours. */
export type TDayPart = "whole" | "half" | "hours";

export type TTimeOffForm = {
  /** Who it's for. Empty: the reader. */
  personId: string;
  /** Empty: the first kind. */
  kindId: string;
  /** Both empty until someone picked them. */
  firstDay: string;
  lastDay: string;
  /** For one day. */
  part: TDayPart;
  hours: string;
  /** For more days. */
  isFirstHalf: boolean;
  isLastHalf: boolean;
  note: string;
};

const MINUTES = 60;

const getPart = (request: TTimeOffRequest): TDayPart => {
  if (request.minutes !== null) return "hours";
  return request.first_day === request.last_day && request.first_is_half ? "half" : "whole";
};

const getInitial = (request: TTimeOffRequest | undefined): TTimeOffForm => ({
  personId: "",
  kindId: request?.kind.id ?? "",
  firstDay: request?.first_day ?? "",
  lastDay: request?.last_day ?? "",
  part: request ? getPart(request) : "whole",
  hours: request?.minutes ? String(Math.round((request.minutes / MINUTES) * 100) / 100) : "",
  isFirstHalf: request?.first_is_half ?? false,
  isLastHalf: request?.last_is_half ?? false,
  note: request?.note ?? "",
});

const toHours = (text: string) => Number(text.trim().replace(",", "."));

/** What's filled in to ask for time off, and the same as the server wants it. */
export const useTimeOffForm = (request: TTimeOffRequest | undefined, kinds: TTimeOffKind[]) => {
  const [form, setForm] = useState(() => getInitial(request));
  // derived values
  const kind = kinds.find(({ id }) => id === form.kindId) ?? kinds[0];
  const isOneDay = form.firstDay === form.lastDay;
  // Another kind can't be asked for by the hour
  const part = form.part === "hours" && kind?.unit !== "hours" ? "whole" : form.part;
  const minutes = isOneDay && part === "hours" ? Math.round(toHours(form.hours) * MINUTES) : null;
  const isComplete = Boolean(kind && form.firstDay && form.lastDay) && (minutes === null || minutes > 0);
  const days: Omit<TTimeOffPreviewParams, "person_id" | "request_id"> | undefined =
    isComplete && kind
      ? {
          kind_id: kind.id,
          first_day: form.firstDay,
          last_day: form.lastDay,
          first_is_half: isOneDay ? part === "half" : form.isFirstHalf,
          last_is_half: !isOneDay && form.isLastHalf,
          minutes,
        }
      : undefined;

  return {
    form,
    change: (changes: Partial<TTimeOffForm>) => setForm((current) => ({ ...current, ...changes })),
    kind,
    isOneDay,
    part,
    /** Empty until the days are picked. */
    days,
  };
};
