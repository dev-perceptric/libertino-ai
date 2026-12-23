/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useState } from "react";
// plane imports
import { setToast } from "@plane/blocks/toast";
import { useTranslation } from "@plane/i18n";
import type { TAIAdminSettings, TAIError, TAISettingsPayload } from "@plane/types";
// services
import { AIService } from "@/services/ai.service";
// local imports
import { useAIErrorText } from "../ai-error";
import { toAIError } from "../helper";

const aiService = new AIService();

export type TAISettingsCardProps = {
  workspaceSlug: string;
  settings: TAIAdminSettings;
  onSaved: (settings: TAIAdminSettings) => void;
};

/** Saves a part of the settings. A mistake the server found in one field stays in `error`, for next to that field. */
export const useSaveSettings = (props: Pick<TAISettingsCardProps, "workspaceSlug" | "onSaved">) => {
  const { workspaceSlug, onSaved } = props;
  // states
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState<TAIError>();
  // hooks
  const { t } = useTranslation();
  const textOf = useAIErrorText();

  /** `fields` are the ones on this card. An error about anything else shows as a toast. */
  const save = async (data: TAISettingsPayload, fields: readonly string[] = []): Promise<boolean> => {
    setIsSaving(true);
    setError(undefined);
    try {
      onSaved(await aiService.updateSettings(workspaceSlug, data));
      setToast({ type: "success", title: t("ai_assistant.settings.saved") });
      return true;
    } catch (thrown) {
      const problem = toAIError(thrown);
      const message = textOf(problem);
      if (problem.field && fields.includes(problem.field)) setError({ ...problem, error: message });
      else setToast({ type: "error", title: t("ai_assistant.common.not_saved"), message });
      return false;
    } finally {
      setIsSaving(false);
    }
  };

  const errorOf = (field: string) => (error?.field === field ? error.error : undefined);

  return { save, isSaving, errorOf, clearError: () => setError(undefined) };
};
