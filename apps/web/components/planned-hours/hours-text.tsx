/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { observer } from "mobx-react";
// plane imports
import { useTranslation } from "@plane/i18n";
import type { THoursSum } from "@plane/types";
import { cn } from "@plane/utils";
// components
import { useDuration } from "@/components/time-tracking/helper";
// hooks
import { useIssuesStore } from "@/hooks/use-issue-layout-store";

/** "3h of 12h", and in words for someone who can't see where it stands. */
export const useHoursText = () => {
  const { t } = useTranslation();
  const formatDuration = useDuration();
  return ([planned, worked]: THoursSum) => {
    const hours = { planned: formatDuration(planned), worked: formatDuration(worked) };
    return {
      text: t(planned ? "planned_hours.of" : "planned_hours.worked", hours),
      label: t(planned ? "planned_hours.label" : "planned_hours.worked", hours),
      isOver: planned > 0 && worked > planned,
    };
  };
};

/** What the work in a group adds up to. Nothing when the list isn't showing hours, or there are none. */
export const GroupHours = observer(function GroupHours(props: { groupId?: string; className?: string }) {
  const { groupId, className } = props;
  const {
    issues: { hours },
  } = useIssuesStore();
  const getHoursText = useHoursText();
  const sum = hours.ofGroup(groupId);
  if (!sum || !(sum[0] || sum[1])) return null;
  const { text, label } = getHoursText(sum);
  return (
    <span className={cn("shrink-0 text-body-xs-regular whitespace-nowrap text-tertiary tabular-nums", className)}>
      <span aria-hidden="true">{text}</span>
      <span className="sr-only">{label}</span>
    </span>
  );
});
