/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useState } from "react";
// plane imports
import { setToast } from "@plane/blocks/toast";
import { useTranslation } from "@plane/i18n";
import type { TRepeatRule } from "@plane/types";
// components
import { showErrorToast } from "@/components/client-portal/team/helper";
// hooks
import { useReloadRules } from "@/hooks/use-repeating-work";
// services
import { RepeatingWorkService } from "@/services/repeating-work.service";

const repeatingWorkService = new RepeatingWorkService();

type TRuleActions = {
  isBusy: boolean;
  setPaused: (rule: TRepeatRule, paused: boolean) => Promise<void>;
  /** True once the rule is gone. */
  stop: (rule: TRepeatRule) => Promise<boolean>;
};

export const useRuleActions = (workspaceSlug: string, projectId: string): TRuleActions => {
  // states
  const [isBusy, setIsBusy] = useState(false);
  // hooks
  const { t } = useTranslation();
  const reloadRules = useReloadRules();

  const run = async (action: () => Promise<unknown>): Promise<boolean> => {
    setIsBusy(true);
    try {
      await action();
      return true;
    } catch (error) {
      showErrorToast(t("repeating_work.action.failed"), error, t("client_portal.common.try_again"));
      return false;
    } finally {
      // Also after an error: someone else may have changed it meanwhile
      await reloadRules();
      setIsBusy(false);
    }
  };

  return {
    isBusy,
    setPaused: async (rule, paused) => {
      await run(() => repeatingWorkService.change(workspaceSlug, projectId, rule.id, { paused }));
    },
    stop: async (rule) => {
      const isGone = await run(() => repeatingWorkService.remove(workspaceSlug, projectId, rule.id));
      if (isGone) setToast({ type: "success", title: t("repeating_work.stopped_toast") });
      return isGone;
    },
  };
};
