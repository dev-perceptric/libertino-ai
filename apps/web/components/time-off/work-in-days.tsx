/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import Link from "next/link";
// plane imports
import { useTranslation } from "@plane/i18n";
import type { TTimeOffWork } from "@plane/types";
// local imports
import { useDays } from "./helper";

type Props = {
  workspaceSlug: string;
  work: TTimeOffWork;
  /** After a yes, the lead of each project gets a message. */
  showsReminders?: boolean;
};

/** The person's work items that are due while they're away. It only shows them; moving them is up to people. */
export function WorkInDays(props: Props) {
  const { workspaceSlug, work, showsReminders } = props;
  // hooks
  const { t } = useTranslation();
  const { formatDay } = useDays();
  if (work.items.length === 0 && work.hidden === 0) return null;

  return (
    <section className="flex flex-col gap-1.5">
      <h3 className="text-body-xs-medium text-primary">{t("time_off.work.title")}</h3>
      <ul className="flex flex-col gap-1.5">
        {work.items.map((item) => (
          <li key={item.id} className="flex flex-col text-body-xs-regular">
            <span className="flex flex-wrap items-baseline gap-x-2">
              <Link
                href={`/${workspaceSlug}/browse/${item.key}/`}
                target="_blank"
                className="min-w-0 rounded-sm break-words text-primary outline-none hover:underline focus-visible:ring-2 focus-visible:ring-accent-strong"
              >
                <span className="text-tertiary">{item.key}</span> {item.name}
              </Link>
              <span className="text-tertiary">{t("time_off.work.due", { day: formatDay(item.due) })}</span>
            </span>
            {showsReminders && item.lead && (
              <span className="text-caption-md-regular text-tertiary">
                {t("time_off.work.reminded", { name: item.lead })}
              </span>
            )}
          </li>
        ))}
        {work.hidden > 0 && (
          <li className="text-body-xs-regular text-tertiary">
            {t(work.items.length > 0 ? "time_off.work.hidden_too" : "time_off.work.hidden", { count: work.hidden })}
          </li>
        )}
      </ul>
    </section>
  );
}
