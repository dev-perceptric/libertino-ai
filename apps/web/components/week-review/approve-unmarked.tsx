/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useState } from "react";
import { chunk } from "lodash-es";
// plane imports
import { Button } from "@makeplane/propel/components/button";
import { setToast } from "@plane/blocks/toast";
import { useTranslation } from "@plane/i18n";
import type { TApproval } from "@plane/types";
// components
import { showTimeError } from "@/components/time-tracking/helper";
// services
import { TimeWeeksService } from "@/services/time-weeks.service";

const timeWeeksService = new TimeWeeksService();

/** What the server takes at once. */
const PART = 50;

type Props = {
  workspaceSlug: string;
  /** What's in the list right now. */
  approvals: readonly TApproval[];
  isDisabled: boolean;
  /** `failed` says why, by request. */
  onDone: (decided: string[], failed: Record<string, string>) => Promise<void>;
};

/** Says yes to every week in the list that has nothing worth a look. */
export function ApproveUnmarked(props: Props) {
  const { workspaceSlug, approvals, isDisabled, onDone } = props;
  // states
  const [isSaving, setIsSaving] = useState(false);
  // hooks
  const { t } = useTranslation();
  // derived values
  const unmarked = approvals.filter(({ kind, card }) => kind === "time" && !card.warnings.length);

  if (!unmarked.length) return null;

  const approve = async () => {
    setIsSaving(true);
    const decided: string[] = [];
    const failed: Record<string, string> = {};
    try {
      for (const part of chunk(unmarked, PART)) {
        // One part after another, so what went through is known when one fails
        // eslint-disable-next-line no-await-in-loop
        const { left_out } = await timeWeeksService.approveUnmarked(
          workspaceSlug,
          part.map(({ record_id }) => record_id)
        );
        const reasons = new Map(left_out.map(({ week_id, text }) => [week_id, text]));
        for (const { id, record_id } of part) {
          const reason = reasons.get(record_id);
          if (reason) failed[id] = reason;
          else decided.push(id);
        }
      }
    } catch (error) {
      showTimeError(t("approvals.not_saved"), error, t("time_weeks.week.no_connection"));
    }
    await onDone(decided, failed);
    const left = Object.keys(failed).length;
    if (decided.length)
      setToast({ type: "success", title: t("time_weeks.inbox.approved", { count: decided.length }) });
    if (left)
      setToast({
        type: "warning",
        title: t("approvals.not_decided", { count: left }),
        message: t("approvals.not_decided_hint"),
      });
    setIsSaving(false);
  };

  return (
    <Button
      variant="secondary"
      size="md"
      stretch="auto"
      label={t("time_weeks.inbox.approve_unmarked", { count: unmarked.length })}
      loading={isSaving}
      disabled={isDisabled}
      onClick={() => void approve()}
    />
  );
}
