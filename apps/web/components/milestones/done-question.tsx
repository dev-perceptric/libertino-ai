/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useState } from "react";
// plane imports
import { Button } from "@makeplane/propel/components/button";
import { useTranslation } from "@plane/i18n";
import type { TMilestone } from "@plane/types";

type TAnswer = "done" | "not_yet";

/** Shown once all linked work is finished. Only a person knows if the milestone is reached. */
export function DoneQuestion(props: { milestone: TMilestone; onAnswer: (answer: TAnswer) => Promise<void> }) {
  const { milestone, onAnswer } = props;
  // states
  const [busy, setBusy] = useState<TAnswer | undefined>();
  // hooks
  const { t } = useTranslation();

  const handleAnswer = async (answer: TAnswer) => {
    setBusy(answer);
    await onAnswer(answer);
    setBusy(undefined);
  };

  return (
    <li className="flex flex-wrap items-center gap-x-4 gap-y-3 rounded-lg border border-subtle px-4 py-3">
      <div className="flex min-w-0 flex-1 basis-60 flex-col gap-0.5">
        <p className="text-body-xs-medium break-words text-primary">
          {t("project_milestones.question", { name: milestone.name })}
        </p>
        <p className="text-body-xs-regular text-tertiary">{t("project_milestones.question_hint")}</p>
      </div>
      <div className="flex flex-wrap gap-2">
        <Button
          variant="secondary"
          size="md"
          stretch="auto"
          label={t("project_milestones.not_yet")}
          loading={busy === "not_yet"}
          disabled={busy === "done"}
          onClick={() => void handleAnswer("not_yet")}
        />
        <Button
          variant="primary"
          size="md"
          stretch="auto"
          label={t("project_milestones.yes")}
          loading={busy === "done"}
          disabled={busy === "not_yet"}
          onClick={() => void handleAnswer("done")}
        />
      </div>
    </li>
  );
}
