/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

// plane imports
import { useTranslation } from "@plane/i18n";
import type { TRepeatDatesParams } from "@plane/types";
import { cn } from "@plane/utils";
// hooks
import useDebounce from "@/hooks/use-debounce";
import { useNextDates } from "@/hooks/use-repeating-work";
// local imports
import { useRuleTexts } from "./describe-rule";
import { useRuleErrors } from "./rule-errors";

const TYPING_MS = 300;

type Props = {
  workspaceSlug: string;
  projectId: string;
  /** Empty while something is missing. Keep it the same object until an answer changes. */
  params: TRepeatDatesParams | undefined;
};

/** The first dates of the answers so far, so people see what they set up. */
export function NextDates(props: Props) {
  const { workspaceSlug, projectId, params } = props;
  // hooks
  const { t } = useTranslation();
  const { formatDay } = useRuleTexts();
  const getRuleError = useRuleErrors();
  const settledParams: TRepeatDatesParams | undefined = useDebounce(params, TYPING_MS);
  const { data: dates, error } = useNextDates(workspaceSlug, projectId, params && settledParams);

  const getText = (): string => {
    if (!params) return "";
    if (error) return getRuleError(error) ?? t("repeating_work.form.dates_failed");
    if (!dates) return "";
    return dates.length
      ? t("repeating_work.form.next", { dates: dates.map(formatDay).join(" · ") })
      : t("repeating_work.form.no_dates");
  };

  return (
    <p
      role="status"
      className={cn(
        "min-h-9 rounded-lg bg-layer-1 px-3 py-2 text-body-xs-medium tabular-nums",
        error && params ? "text-danger-primary" : "text-secondary"
      )}
    >
      {getText()}
    </p>
  );
}
