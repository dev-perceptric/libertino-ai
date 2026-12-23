/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useCallback } from "react";
// plane imports
import { useTranslation } from "@plane/i18n";
import type { TRepeatRulePayload } from "@plane/types";

/** What the server answers when it can't use a rule. */
export type TRuleError = { error?: string; field?: keyof TRepeatRulePayload };

// The server only speaks English. A field has one thing that can be wrong with it
const KEYS: Readonly<Partial<Record<keyof TRepeatRulePayload, string>>> = {
  every: "repeating_work.form.every_range",
  weekdays: "repeating_work.form.weekdays_required",
  next_date: "repeating_work.form.date_passed",
  ends_on: "repeating_work.form.ends_too_early",
  due_after: "repeating_work.form.due_range",
};

/** What's wrong, in the reader's language. Empty if it isn't about a field we know. */
export const useRuleErrors = (): ((error: unknown) => string | undefined) => {
  const { t } = useTranslation();

  return useCallback(
    (error) => {
      const { field } = (error ?? {}) as TRuleError;
      const key = field && KEYS[field];
      return key && t(key);
    },
    [t]
  );
};
