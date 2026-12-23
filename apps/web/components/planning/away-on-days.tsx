/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

// plane imports
import { useTranslation } from "@plane/i18n";
import { dayNumber } from "@plane/utils";
// components
import { useDays } from "@/components/time-off/helper";
import { Warning } from "@/components/time-off/preview-lines";
// hooks
import { useAway } from "@/hooks/use-time-off";

/** The server answers for this many days at most. */
const MOST_DAYS = 200;

type Props = {
  workspaceSlug: string;
  personIds: string[];
  first: string;
  last: string;
};

/** Says who of these people isn't there on some of the days. Booking them is still allowed. */
export function AwayOnDays(props: Props) {
  const { workspaceSlug, personIds, first, last } = props;
  // hooks
  const { t } = useTranslation();
  const { formatDays } = useDays();
  const canAsk = personIds.length > 0 && dayNumber(last) - dayNumber(first) < MOST_DAYS;
  const { data } = useAway(canAsk ? workspaceSlug : undefined, first, last);
  const away = (data?.people ?? []).filter(
    ({ person, away: isAway, state }) => isAway && state !== "waiting" && personIds.includes(person.id)
  );

  return (
    <div aria-live="polite" className="flex flex-col gap-1 not-empty:mt-2">
      {away.map((row) => (
        <Warning
          key={`${row.person.id}-${row.first_day}`}
          text={t("planning.form.away", { name: row.person.name, days: formatDays(row) })}
        />
      ))}
    </div>
  );
}
