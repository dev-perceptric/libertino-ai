/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { observer } from "mobx-react";
import Link from "next/link";
import { useParams } from "next/navigation";
// plane imports
import { useTranslation } from "@plane/i18n";
// hooks
import { useRecordRuns } from "@/hooks/use-automation-rules";
// local imports
import { getBuilderPath } from "./content";

const WORK_ITEM = "work_item";

type Props = {
  issueId: string | undefined;
  /** Of a line in the history. Every line of one change has the same number. */
  epoch?: number;
  commentId?: string;
};

/** Says that a rule made this change or wrote this comment. Guests and clients never see it. */
export const RuleNote = observer(function RuleNote(props: Props) {
  const { issueId, epoch, commentId } = props;
  // router
  const { workspaceSlug } = useParams();
  const slug = workspaceSlug?.toString() ?? "";
  // hooks
  const { t } = useTranslation();
  const { data: runs } = useRecordRuns(slug, WORK_ITEM, issueId);
  // derived values
  const run = runs?.find(
    ({ epochs, comment_ids }) =>
      (epoch !== undefined && epochs.includes(epoch)) || (commentId !== undefined && comment_ids.includes(commentId))
  );

  if (!run) return null;

  const text = ` ${t("automation_rules.note", { name: run.name })}`;
  // The rule was deleted. What it did stays, and so does its name
  if (run.is_gone) return <span className="text-tertiary">{text}</span>;

  return (
    <Link href={getBuilderPath(slug, run.automation_id)} className="text-tertiary underline-offset-2 hover:underline">
      {text}
    </Link>
  );
});
