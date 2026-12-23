/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

// plane imports
import { Badge } from "@makeplane/propel/components/badge";
import { useTranslation } from "@plane/i18n";
import type { TBudget } from "@plane/types";
// local imports
import { usePeriodName } from "./helper";
import { addDays, getPeriodOf } from "./period-name";

/** That a retainer is paused, will be, or has a last month. */
export function RetainerBadges(props: { budget: Pick<TBudget, "every" | "state" | "ends_on" | "paused_from" | "paused_until">; today: string }) {
  const { budget, today } = props;
  const { every, state, ends_on, paused_from, paused_until } = budget;
  // hooks
  const { t } = useTranslation();
  const getPeriodName = usePeriodName();
  if (!every || state !== "active") return null;
  const getName = (day: string) => getPeriodName(getPeriodOf(day, every), every, true);

  const getPause = () => {
    if (!paused_from || (paused_until && paused_until < today)) return undefined;
    // It stops before the pause would start
    if (ends_on && ends_on < paused_from) return undefined;
    if (paused_from > today) return t("retainers.badge.pauses", { period: getName(paused_from) });
    if (!paused_until) return t("retainers.badge.paused");
    return t("retainers.badge.paused_until", { period: getName(addDays(paused_until, 1)) });
  };
  const badges = [
    getPause(),
    ends_on && ends_on >= today && t("retainers.badge.stops", { period: getName(ends_on) }),
  ].filter((label): label is string => Boolean(label));

  return badges.map((label) => <Badge key={label} variant="neutral" size="sm" label={label} />);
}
