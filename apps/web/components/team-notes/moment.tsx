/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

// plane imports
import { useTranslation } from "@plane/i18n";
// components
import { useDates } from "@/components/project-overview/helper";
import { getIntlLocale } from "@/components/time-tracking/helper";

/** "4 days ago", with the exact time for whoever wants it. */
export function Moment(props: { at: string }) {
  const { at } = props;
  // hooks
  const { currentLocale } = useTranslation();
  const { formatAgo } = useDates();
  const exact = new Intl.DateTimeFormat(getIntlLocale(currentLocale), { dateStyle: "full", timeStyle: "short" });

  return (
    <time dateTime={at} title={exact.format(new Date(at))} className="text-caption-md-regular text-tertiary">
      {formatAgo(at)}
    </time>
  );
}
