/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useState } from "react";
import { observer } from "mobx-react";
// plane imports
import { Button } from "@makeplane/propel/components/button";
import { Icon } from "@makeplane/propel/components/icon";
import { IconButton } from "@makeplane/propel/components/icon-button";
import { CatchupOutline } from "@makeplane/propel/icons";
import { useTranslation } from "@plane/i18n";
import type { TAISummary, TAISummaryPeriod, TAISummaryRecord } from "@plane/types";
// hooks
import { useAI } from "@/hooks/use-ai";
// services
import { AIService } from "@/services/ai.service";
// local imports
import { CatchUpDialog } from "./catch-up-dialog";
import { useQuestion } from "./use-question";

const aiService = new AIService();

type Props = {
  workspaceSlug: string;
  recordType: TAISummaryRecord;
  recordId: string;
  /** What the dialog calls it: a work item's key, a project's or a client's name */
  name: string;
  /** The project it belongs to, for a work item and a project */
  projectId?: string;
  /** Only the icon, on every screen. On phones that's always so. */
  isCompact?: boolean;
};

/** "Catch me up" on a work item, a project or a client. */
export const CatchUpButton = observer(function CatchUpButton(props: Props) {
  const { workspaceSlug, recordType, recordId, name, projectId, isCompact = false } = props;
  // states
  const [isOpen, setIsOpen] = useState(false);
  const [period, setPeriod] = useState<TAISummaryPeriod>("last_visit");
  // hooks
  const { t } = useTranslation();
  const { can } = useAI(workspaceSlug);
  const { question, ask, forget } = useQuestion<TAISummary>();

  if (!can("summary", { projectId, clientId: recordType === "client" ? recordId : undefined })) return null;

  const askFor = (next: TAISummaryPeriod) => {
    setPeriod(next);
    void ask(() => aiService.summary(workspaceSlug, { record_type: recordType, record_id: recordId, period: next }));
  };

  const handleOpen = () => {
    setIsOpen(true);
    askFor("last_visit");
  };

  const label = t("ai_assistant.catch_up.button");
  const icon = <Icon icon={CatchupOutline} />;

  return (
    <>
      {!isCompact && (
        <span className="hidden sm:block">
          <Button variant="secondary" size="md" stretch="auto" icon={icon} label={label} onClick={handleOpen} />
        </span>
      )}
      <span className={isCompact ? undefined : "sm:hidden"}>
        <IconButton variant="secondary" size="md" aria-label={label} icon={icon} onClick={handleOpen} />
      </span>
      <CatchUpDialog
        name={name}
        isOpen={isOpen}
        period={period}
        question={question}
        onAsk={askFor}
        onClose={() => {
          setIsOpen(false);
          forget();
        }}
      />
    </>
  );
});
