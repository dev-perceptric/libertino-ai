/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useState } from "react";
// plane imports
import { setToast } from "@plane/blocks/toast";
import { useTranslation } from "@plane/i18n";
import type { TAutomationRule, TAutomationRuleDetail, TRuleChange, TRuleContent } from "@plane/types";
// components
import { showErrorToast } from "@/components/client-portal/team/helper";
// hooks
import { useAutomationSettings, useRefreshRules } from "@/hooks/use-automation-rules";
import { useAppRouter } from "@/hooks/use-app-router";
// services
import { AutomationRulesService, RuleError } from "@/services/automation-rules.service";
// local imports
import { getBuilderPath, getContent, MAX_NAME } from "./content";

const rulesService = new AutomationRulesService();

/** Tells the builder to point at what's still missing. */
export const FIX_PARAM = "fix";

type TRuleActions = {
  isBusy: boolean;
  /** When a rule that was just turned on starts to work */
  getStartText: (rule: TAutomationRuleDetail) => string;
  turnOn: (rule: TAutomationRule, takeOver?: boolean) => Promise<TAutomationRuleDetail | undefined>;
  turnOff: (rule: TAutomationRule) => Promise<TAutomationRuleDetail | undefined>;
  rename: (rule: TAutomationRule, name: string) => Promise<TAutomationRuleDetail | undefined>;
  /** Makes a new rule that says the same, switched off. */
  copy: (content: TRuleContent) => Promise<TAutomationRuleDetail | undefined>;
  remove: (rule: TAutomationRule) => Promise<boolean>;
};

/** Everything someone can do with a saved rule. Each one says how it went and refreshes the lists. */
export const useRuleActions = (workspaceSlug: string): TRuleActions => {
  // states
  const [isBusy, setIsBusy] = useState(false);
  // router
  const router = useAppRouter();
  // hooks
  const refresh = useRefreshRules(workspaceSlug);
  const { data: settings } = useAutomationSettings(workspaceSlug);
  const { t } = useTranslation();

  const run = async <TResult>(request: () => Promise<TResult>, title: string): Promise<TResult | undefined> => {
    setIsBusy(true);
    try {
      const result = await request();
      await refresh();
      return result;
    } catch (error) {
      showErrorToast(title, error, t("client_portal.common.try_again"));
      return undefined;
    } finally {
      setIsBusy(false);
    }
  };

  const update = (rule: TAutomationRule, change: TRuleChange) => rulesService.update(workspaceSlug, rule.id, change);

  const getStartText = ({ left_alone }: TAutomationRuleDetail) => {
    if (settings?.is_paused) return t("automation_rules.toast.all_paused");
    return left_alone
      ? t("automation_rules.toast.left_alone", { count: left_alone })
      : t("automation_rules.toast.on_description");
  };

  const turnOn = async (rule: TAutomationRule, takeOver = false) => {
    setIsBusy(true);
    try {
      const saved = await update(rule, { state: "on", ...(takeOver ? { take_over: true as const } : {}) });
      setToast({ type: "success", title: t("automation_rules.toast.on"), message: getStartText(saved) });
      await refresh();
      return saved;
    } catch (error) {
      if (!(error instanceof RuleError) || !error.missing) {
        showErrorToast(t("automation_rules.toast.not_changed"), error, t("client_portal.common.try_again"));
        return undefined;
      }
      setToast({
        type: "error",
        title: t("automation_rules.toast.missing"),
        message: t("automation_rules.toast.missing_description"),
      });
      router.push(`${getBuilderPath(workspaceSlug, rule.id)}?${FIX_PARAM}=1`);
      return undefined;
    } finally {
      setIsBusy(false);
    }
  };

  const turnOff = async (rule: TAutomationRule) => {
    const saved = await run(() => update(rule, { state: "off" }), t("automation_rules.toast.not_changed"));
    if (saved) setToast({ type: "success", title: t("automation_rules.toast.off") });
    return saved;
  };

  const rename = async (rule: TAutomationRule, name: string) => {
    const saved = await run(() => update(rule, { name, version: rule.version }), t("automation_rules.toast.not_saved"));
    if (saved) setToast({ type: "success", title: t("automation_rules.toast.saved") });
    return saved;
  };

  const copy = async (content: TRuleContent) => {
    const name = t("automation_rules.copy_name", { name: content.name }).slice(0, MAX_NAME);
    const saved = await run(
      () => rulesService.create(workspaceSlug, { ...getContent(content), name }),
      t("automation_rules.toast.not_copied")
    );
    if (saved) setToast({ type: "success", title: t("automation_rules.toast.copied") });
    return saved;
  };

  const remove = async (rule: TAutomationRule) => {
    const isRemoved = await run(async () => {
      await rulesService.remove(workspaceSlug, rule.id);
      return true;
    }, t("automation_rules.toast.not_deleted"));
    if (isRemoved) setToast({ type: "success", title: t("automation_rules.toast.deleted") });
    return Boolean(isRemoved);
  };

  return { isBusy, getStartText, turnOn, turnOff, rename, copy, remove };
};
