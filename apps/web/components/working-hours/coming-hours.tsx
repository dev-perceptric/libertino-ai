/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

// plane imports
import { useTranslation } from "@plane/i18n";
import type { THoursChange } from "@plane/types";
// components
import { useDates } from "@/components/project-overview/helper";
// local imports
import { getComingHours, useHoursText } from "./helper";

/** The next hours that were agreed on and haven't started yet. */
export function ComingHours(props: { changes: THoursChange[] }) {
  // hooks
  const { t } = useTranslation();
  const { formatDate } = useDates();
  const { formatTotal } = useHoursText();
  // derived values
  const [next] = getComingHours(props.changes);
  if (!next) return null;

  return (
    <p className="text-caption-md-regular text-secondary">
      {t("working_hours.starts_later", { date: formatDate(next.starts_on), hours: formatTotal(next) })}
    </p>
  );
}
