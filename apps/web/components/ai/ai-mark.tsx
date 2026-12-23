/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import useSWR from "swr";
// plane imports
import { AiStar1Outline } from "@makeplane/propel/icons";
import { useTranslation } from "@plane/i18n";
// services
import { AIService } from "@/services/ai.service";

const aiService = new AIService();

/** Says that AI wrote something, and who checked it when that isn't clear from what's next to it. */
export function AIMark(props: { checkedBy?: string }) {
  const { checkedBy } = props;
  // plane hooks
  const { t } = useTranslation();
  return (
    <span className="inline-flex items-center gap-1 text-caption-md-regular text-tertiary">
      <AiStar1Outline className="size-3.5 shrink-0" aria-hidden />
      <span className="min-w-0 break-words">
        {checkedBy ? t("ai_assistant.mark.checked_by", { name: checkedBy }) : t("ai_assistant.mark.label")}
      </span>
    </span>
  );
}

/** The newest mark of a page. Extra information, so it shows nothing while loading or when that fails. */
export function PageAIMark(props: { workspaceSlug: string; pageId: string }) {
  const { workspaceSlug, pageId } = props;
  // hooks
  const { data } = useSWR(`AI_MARKS_PAGE_${pageId}`, () =>
    aiService.marks(workspaceSlug, { record_type: "page", record_id: pageId, limit: 1 })
  );
  const mark = data?.results[0];
  if (!mark) return null;
  return (
    <div className="mt-2">
      <AIMark checkedBy={mark.person} />
    </div>
  );
}
