/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useCallback } from "react";
// plane imports
import { useTranslation } from "@plane/i18n";
import type { TReminderStep } from "@plane/types";
// components
import { useDay, useMoney } from "@/components/budgets/helper";
import { addDays } from "@/components/budgets/retainer/period-name";
import { today } from "@/components/time-tracking/helper";
// hooks
import { useWorkspace } from "@/hooks/store/use-workspace";

/** What a text can have in it. The server fills them in when the reminder goes out. */
export const REMINDER_WORDS = "{number}, {left}, {due}, {client}";
export const LONGEST_SUBJECT = 200;
export const LONGEST_TEXT = 5000;

const EXAMPLE_NUMBER = "INV-0042";
const EXAMPLE_AMOUNT = "1200";
const EXAMPLE_DAYS = 7;

/** "3 days before", "On the due date" or "7 days after". */
export const useReminderMoment = () => {
  const { t } = useTranslation();
  return useCallback(
    (days: number): string => {
      if (!days) return t("invoice_reminders.moment.on");
      return t(days < 0 ? "invoice_reminders.moment.before" : "invoice_reminders.moment.after", {
        count: Math.abs(days),
      });
    },
    [t]
  );
};

/** A text as a client could get it, with a made-up invoice in it. */
export const useReminderExample = () => {
  // store hooks
  const { currentWorkspace } = useWorkspace();
  // hooks
  const { t } = useTranslation();
  const formatMoney = useMoney();
  const formatDay = useDay();

  return (text: string, days: TReminderStep["days"]): string => {
    const words: Record<string, string> = {
      "{number}": EXAMPLE_NUMBER,
      "{left}": formatMoney(EXAMPLE_AMOUNT, currentWorkspace?.currency ?? "USD"),
      "{due}": formatDay(addDays(today(), days ? -days : EXAMPLE_DAYS)),
      "{client}": t("invoice_reminders.plan.sample_client"),
    };
    // A word between braces. Matches "{left}" in "Pay {left} now"; leaves "left" and "{ left }" alone.
    // https://regex101.com/?flavor=javascript&regex=%5C%7B%5Ba-z%5D%2B%5C%7D&flags=g&testString=Pay%20%7Bleft%7D%20now%0Aleft%0A%7B%20left%20%7D
    return text.replace(/\{[a-z]+\}/g, (word) => words[word] ?? word);
  };
};
