/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useRef, useState } from "react";
import { observer } from "mobx-react";
import Link from "next/link";
// plane imports
import { Button } from "@makeplane/propel/components/button";
import { Icon } from "@makeplane/propel/components/icon";
import { RepeatOutline } from "@makeplane/propel/icons";
import { Loader } from "@plane/blocks/skeleton";
import { useTranslation } from "@plane/i18n";
import type { TRepeatRule } from "@plane/types";
// components
import { IssueDetailSidebarGroup } from "@/components/issues/issue-detail/sidebar-group";
// hooks
import { keepFocus } from "@/hooks/keep-focus";
import { useIssueDetail } from "@/hooks/store/use-issue-detail";
import { useProject } from "@/hooks/store/use-project";
import { useWorkItemRepeat } from "@/hooks/use-repeating-work";
// local imports
import { useRuleTexts } from "./describe-rule";
import { repeatDialog } from "./opener";
import { StopDialog } from "./stop-dialog";
import { useRuleActions } from "./use-rule-actions";

type RuleProps = {
  workspaceSlug: string;
  projectId: string;
  name: string;
  rule: TRepeatRule;
  onChange: () => void;
  onStopped: () => void;
};

const WorkItemRule = observer(function WorkItemRule(props: RuleProps) {
  const { workspaceSlug, projectId, name, rule, onChange, onStopped } = props;
  // states
  const [isStopping, setIsStopping] = useState(false);
  // store hooks
  const { getProjectById } = useProject();
  // hooks
  const { t } = useTranslation();
  const { describe, getStatus } = useRuleTexts();
  const { isBusy, setPaused, stop } = useRuleActions(workspaceSlug, projectId);
  // derived values
  const isPaused = rule.state === "paused";

  return (
    <>
      <div className="flex flex-col gap-0.5">
        <p className="text-body-xs-medium break-words text-primary">{describe(rule)}</p>
        <p className="text-caption-md-regular text-tertiary">{getStatus(rule)}</p>
      </div>
      {!getProjectById(projectId)?.archived_at && (
        <div className="flex flex-wrap gap-2">
          <Button
            variant="secondary"
            size="md"
            stretch="auto"
            label={t("repeating_work.action.change")}
            onClick={onChange}
          />
          {rule.state !== "ended" && (
            <Button
              variant="ghost"
              size="md"
              stretch="auto"
              label={t(isPaused ? "repeating_work.action.resume" : "repeating_work.action.pause")}
              loading={isBusy && !isStopping}
              onClick={() => void setPaused(rule, !isPaused)}
            />
          )}
          <Button
            variant="ghost"
            size="md"
            stretch="auto"
            label={t("repeating_work.action.stop")}
            onClick={() => setIsStopping(true)}
          />
        </div>
      )}
      <StopDialog
        name={name}
        isOpen={isStopping}
        isSubmitting={isBusy}
        onClose={() => setIsStopping(false)}
        onStop={async () => {
          const isGone = await stop(rule);
          setIsStopping(false);
          if (isGone) onStopped();
        }}
      />
    </>
  );
});

type Props = { workspaceSlug: string; projectId: string; issueId: string; disabled: boolean };

/** When a work item repeats, or where it was copied from. Guests don't see it. */
export const WorkItemRepeatSection = observer(function WorkItemRepeatSection(props: Props) {
  const { workspaceSlug, projectId, issueId, disabled } = props;
  // refs
  const contentRef = useRef<HTMLDivElement>(null);
  // store hooks
  const { getProjectIdentifierById } = useProject();
  const {
    issue: { getIssueById },
  } = useIssueDetail();
  // hooks
  const { t } = useTranslation();
  const { data, error, mutate, canView } = useWorkItemRepeat(workspaceSlug, projectId, issueId);
  // derived values
  const name = getIssueById(issueId)?.name ?? "";
  const rule = data?.results[0];
  const original = data?.made_from;

  // Work that can't be changed and never repeated has nothing to show here
  if (!canView || (data && disabled && !rule && !original)) return null;

  // "Repeat" and "Change" take each other's place, so the keyboard goes from one to the other
  const focusFirstAction = (): void => keepFocus(() => contentRef.current?.querySelector("button"));
  const openDialog = (): void => repeatDialog.open({ projectId, issueId, name, onSaved: focusFirstAction });

  const getContent = () => {
    if (rule)
      return (
        <WorkItemRule
          workspaceSlug={workspaceSlug}
          projectId={projectId}
          name={name}
          rule={rule}
          onChange={openDialog}
          onStopped={focusFirstAction}
        />
      );
    if (data)
      return (
        !original && (
          <span className="self-start">
            <Button
              variant="ghost"
              size="md"
              stretch="auto"
              icon={<Icon icon={RepeatOutline} />}
              label={t("repeating_work.repeat")}
              onClick={openDialog}
            />
          </span>
        )
      );
    if (error)
      return (
        <div className="flex flex-wrap items-center gap-2">
          <p className="text-caption-md-regular text-tertiary">{t("repeating_work.load_failed")}</p>
          <Button
            variant="ghost"
            size="md"
            stretch="auto"
            label={t("client_portal.common.retry")}
            onClick={() => void mutate()}
          />
        </div>
      );
    return (
      <Loader>
        <Loader.Item height="28px" width="100%" />
      </Loader>
    );
  };

  return (
    <IssueDetailSidebarGroup label={t("repeating_work.title")}>
      {original && (
        <Link
          href={`/${workspaceSlug}/browse/${getProjectIdentifierById(projectId)}-${original.sequence_id}/`}
          className="self-start text-body-xs-regular break-words text-secondary hover:underline"
        >
          {t("repeating_work.made_from", { name: original.name })}
        </Link>
      )}
      <div ref={contentRef} className="flex flex-col gap-2 empty:hidden">
        {getContent()}
      </div>
    </IssueDetailSidebarGroup>
  );
});
