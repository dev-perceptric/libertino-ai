/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

// plane imports
import { useTranslation } from "@plane/i18n";
import type { TTimeOffAwayToo } from "@plane/types";
// local imports
import { useDays } from "./helper";

/** Who else isn't there on some of these days. */
export function AwayToo(props: { people: TTimeOffAwayToo[] }) {
  const { people } = props;
  // hooks
  const { t } = useTranslation();
  const { formatDays } = useDays();
  if (people.length === 0) return null;

  return (
    <section className="flex flex-col gap-1.5">
      <h3 className="text-body-xs-medium text-primary">{t("time_off.away_too")}</h3>
      <ul className="flex flex-col gap-1">
        {people.map((row) => (
          <li
            key={`${row.person.id}-${row.first_day}`}
            className="flex flex-wrap gap-x-2 text-body-xs-regular text-primary"
          >
            <span className="min-w-0 break-words">{row.person.name}</span>
            <span className="text-tertiary">{formatDays(row)}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}
