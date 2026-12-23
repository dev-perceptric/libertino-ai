/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import Link from "next/link";
// plane imports
import { useTranslation } from "@plane/i18n";
import type { TTimeOffBooked } from "@plane/types";
// local imports
import { useDays } from "./helper";

type Props = {
  workspaceSlug: string;
  /** Whose bookings they are. */
  personId: string | undefined;
  booked: TTimeOffBooked;
};

/** What the person was planned on while they're away. The plan is where someone changes it. */
export function BookedInDays(props: Props) {
  const { workspaceSlug, personId, booked } = props;
  // hooks
  const { t } = useTranslation();
  const { formatDays } = useDays();
  if (booked.items.length === 0 && !booked.hidden) return null;

  const getPlanUrl = (day: string) =>
    `/${workspaceSlug}/planning/?${new URLSearchParams({ from: day, ...(personId && { person: personId }) })}`;

  return (
    <section className="flex flex-col gap-1.5">
      <h3 className="text-body-xs-medium text-primary">{t("time_off.booked.title")}</h3>
      <ul className="flex flex-col gap-1">
        {booked.items.map((booking) => (
          <li key={booking.id} className="flex flex-wrap items-baseline gap-x-2 text-body-xs-regular">
            <Link
              href={getPlanUrl(booking.first_day)}
              target="_blank"
              className="min-w-0 rounded-sm break-words text-primary outline-none hover:underline focus-visible:ring-2 focus-visible:ring-accent-strong"
            >
              {booking.project.name}
            </Link>
            <span className="text-tertiary">{formatDays(booking)}</span>
            {!booking.is_firm && <span className="text-tertiary">{t("planning.maybe")}</span>}
          </li>
        ))}
        {booked.hidden && <li className="text-body-xs-regular text-tertiary">{t("time_off.booked.hidden")}</li>}
      </ul>
      {booked.items.length > 0 && <p className="text-caption-md-regular text-tertiary">{t("time_off.booked.stays")}</p>}
    </section>
  );
}
