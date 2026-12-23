/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { observer } from "mobx-react";
import { AiStar1Outline } from "@makeplane/propel/icons";
// plane imports
import { ActivityTimelineItem, ActivityTimelineTimestamp } from "@plane/blocks/activity";
import { useTranslation } from "@plane/i18n";
import { calculateTimeAgo, renderFormattedDate, renderFormattedTime } from "@plane/utils";
// hooks
import { useIssueDetail } from "@/hooks/store/use-issue-detail";
import { useMember } from "@/hooks/store/use-member";

const KINDS = new Set(["comment", "description", "work_item"]);

type TIssueAIActivity = { activityId: string; ends: "top" | "bottom" | undefined };

/** Someone took over a text AI wrote. The person stands inside the sentence, so there's no actor in front. */
export const IssueAIActivity = observer(function IssueAIActivity(props: TIssueAIActivity) {
  const { activityId, ends } = props;
  // hooks
  const {
    activity: { getActivityById },
  } = useIssueDetail();
  const { getUserDetails } = useMember();
  const { t } = useTranslation();
  // derived values
  const activity = getActivityById(activityId);

  if (!activity?.new_value || !KINDS.has(activity.new_value)) return null;

  const name =
    getUserDetails(activity.actor)?.display_name ?? activity.actor_detail?.display_name ?? t("common.deactivated_user");

  return (
    <ActivityTimelineItem
      icon={<AiStar1Outline width={14} height={14} className="text-secondary" aria-hidden="true" />}
      showConnector={ends !== "bottom"}
      timestamp={
        <ActivityTimelineTimestamp
          tooltip={`${renderFormattedDate(activity.created_at)}, ${renderFormattedTime(activity.created_at)}`}
        >
          {calculateTimeAgo(activity.created_at)}
        </ActivityTimelineTimestamp>
      }
    >
      {t(`ai_assistant.mark.${activity.new_value}`, { name })}
    </ActivityTimelineItem>
  );
});
