/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useState } from "react";
// plane imports
import { Banner } from "@makeplane/propel/components/banner";
import { Button } from "@makeplane/propel/components/button";
import { useTranslation } from "@plane/i18n";
import type { TAutomationRule, TAutomationRuleDetail } from "@plane/types";
// hooks
import { useAppRouter } from "@/hooks/use-app-router";
// local imports
import { getBuilderPath } from "./content";
import { describePause } from "./notes";
import { TakeOverDialog } from "./rule-dialogs";
import { FIX_PARAM, useRuleActions } from "./use-rule-actions";

/** Whoever turns these on again becomes the owner, because the old one can't be. */
const NEEDS_NEW_OWNER = new Set(["owner_left", "owner_lost_access"]);
const MISSING = "missing";

type Props = {
  workspaceSlug: string;
  rule: TAutomationRule;
  onChanged?: (rule: TAutomationRuleDetail) => void;
  /** Already on the page where it can be fixed */
  isInBuilder?: boolean;
};

/** Says why a rule paused and offers the next step. */
export function RulePause(props: Props) {
  const { workspaceSlug, rule, onChanged, isInBuilder } = props;
  // states
  const [isTakingOver, setIsTakingOver] = useState(false);
  // router
  const router = useAppRouter();
  // hooks
  const { t } = useTranslation();
  const { isBusy, turnOn } = useRuleActions(workspaceSlug);
  // derived values
  const needsNewOwner = NEEDS_NEW_OWNER.has(rule.pause_reason);
  const needsFix = rule.pause_reason === MISSING;

  const handleTurnOn = async () => {
    const saved = await turnOn(rule, needsNewOwner);
    setIsTakingOver(false);
    if (saved) onChanged?.(saved);
  };

  const handleClick = () => {
    if (needsNewOwner) setIsTakingOver(true);
    else if (needsFix) router.push(`${getBuilderPath(workspaceSlug, rule.id)}?${FIX_PARAM}=1`);
    else void handleTurnOn();
  };

  const getLabel = () => {
    if (needsNewOwner) return t("automation_rules.action.take_over");
    return t(`automation_rules.action.${needsFix ? "fix" : "turn_on_again"}`);
  };

  const canAct = needsNewOwner || needsFix ? rule.can_edit : rule.can_switch;

  return (
    <>
      <TakeOverDialog
        name={rule.name}
        isOpen={isTakingOver}
        isBusy={isBusy}
        onClose={() => setIsTakingOver(false)}
        onTakeOver={() => void handleTurnOn()}
      />
      <Banner
        placement="inline"
        variant="warning"
        title={describePause(t, rule)}
        actions={
          canAct && !(needsFix && isInBuilder) ? (
            <Button
              variant="secondary"
              size="md"
              stretch="auto"
              label={getLabel()}
              loading={isBusy}
              onClick={handleClick}
            />
          ) : undefined
        }
      />
    </>
  );
}
