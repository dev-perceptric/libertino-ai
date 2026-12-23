/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { observer } from "mobx-react";
import useSWR from "swr";
// plane imports
import { useTranslation } from "@plane/i18n";
import type { TRuleAction } from "@plane/types";
// hooks
import useDebounce from "@/hooks/use-debounce";
// services
import { AutomationRulesService } from "@/services/automation-rules.service";
// local imports
import { hasPlace } from "../content";
import { ThingPicker } from "../pickers";
import { MessagePreview, StepLines } from "../result-parts";
import { useRuleThings } from "../rule-things";
import { useRuleEditor } from "./editor-context";

const rulesService = new AutomationRulesService();

const DELAY_MS = 600;

/** The texts of a step. Without one there's nothing to show. */
const hasText = (action: TRuleAction): boolean => {
  if (action.do === "make_work_item") return Boolean(action.name && action.project);
  return "text" in action && Boolean(action.text);
};

/** How a step reads with a real record, a moment after someone stops typing. */
export const ActionPreview = observer(function ActionPreview({ action }: { action: TRuleAction }) {
  // hooks
  const { t } = useTranslation();
  const { workspaceSlug } = useRuleThings();
  const { content, ruleId, recordId, setRecordId } = useRuleEditor();
  // derived values
  const { trigger, is_everywhere, project_ids } = content;
  const isReady = Boolean(trigger.key) && hasPlace(content) && hasText(action);
  const question = JSON.stringify({ trigger, action, is_everywhere, project_ids, record_id: recordId });
  const asked = useDebounce(question, DELAY_MS);
  const { data, error, isLoading } = useSWR(
    isReady && asked === question ? `AUTOMATION_RULE_PREVIEW_${workspaceSlug}_${asked}` : null,
    () => rulesService.preview(workspaceSlug, { trigger, action, is_everywhere, project_ids, record_id: recordId }),
    { shouldRetryOnError: false, revalidateOnFocus: false, revalidateOnReconnect: false }
  );
  const { data: choice } = useSWR(
    ruleId ? `AUTOMATION_RULE_PREVIEW_RECORDS_${workspaceSlug}_${ruleId}` : null,
    () => rulesService.testRecords(workspaceSlug, ruleId ?? ""),
    { shouldRetryOnError: false, revalidateOnFocus: false }
  );

  // derived values
  const records = choice?.needs_record ? choice.records : [];
  const canPick = records.length > 1;
  const shownId = recordId ?? data?.record?.id;
  const isPicked = canPick && records.some(({ id }) => id === shownId);

  if (!isReady) return null;

  const getBody = () => {
    if (error) return <p className="text-body-xs-regular text-secondary">{t("automation_rules.preview.failed")}</p>;
    if (!data)
      return (
        <p className="text-body-xs-regular text-tertiary">{isLoading ? t("automation_rules.preview.loading") : ""}</p>
      );
    if (!data.record && !data.messages.length && !data.changes.length && !data.code)
      return <p className="text-body-xs-regular text-secondary">{t("automation_rules.preview.none")}</p>;
    const notes = [...(data.code ? [{ code: data.code, params: data.params }] : []), ...data.notes];
    return (
      <>
        {data.record && !isPicked && (
          <p className="text-caption-md-regular break-words text-tertiary">
            {t("automation_rules.preview.with", { name: data.record.name })}
          </p>
        )}
        <MessagePreview messages={data.messages} step={action.do} />
        <StepLines notes={notes} changes={data.changes} isWarning />
      </>
    );
  };

  return (
    <div className="flex flex-col gap-2 border-t border-subtle pt-3">
      <h5 className="text-body-xs-medium text-secondary">{t("automation_rules.preview.title")}</h5>
      {canPick && (
        <ThingPicker
          isSingle
          label={t("automation_rules.preview.other")}
          things={records.map(({ id, name }) => ({ id, name }))}
          value={isPicked && shownId ? [shownId] : []}
          onChange={([id]) => setRecordId(id)}
        />
      )}
      <div role="status" className="flex flex-col gap-2">
        {getBody()}
      </div>
    </div>
  );
});
