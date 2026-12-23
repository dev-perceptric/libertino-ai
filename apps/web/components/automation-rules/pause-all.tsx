/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useState } from "react";
// plane imports
import { Banner } from "@makeplane/propel/components/banner";
import { Button } from "@makeplane/propel/components/button";
import { ConfirmDialog } from "@plane/blocks/dialog";
import { setToast } from "@plane/blocks/toast";
import { useTranslation } from "@plane/i18n";
// components
import { showErrorToast } from "@/components/client-portal/team/helper";
// hooks
import { useAutomationSettings, useRefreshRules } from "@/hooks/use-automation-rules";
// services
import { AutomationRulesService } from "@/services/automation-rules.service";
// local imports
import { useMoment } from "./use-moment";

const rulesService = new AutomationRulesService();

type Props = { workspaceSlug: string };

const usePauseAll = (workspaceSlug: string) => {
  // states
  const [isBusy, setIsBusy] = useState(false);
  // hooks
  const { t } = useTranslation();
  const { data: settings, mutate } = useAutomationSettings(workspaceSlug);
  const refresh = useRefreshRules(workspaceSlug);

  const setPaused = async (isPaused: boolean) => {
    setIsBusy(true);
    try {
      await mutate(await rulesService.updateSettings(workspaceSlug, isPaused), { revalidate: false });
      await refresh();
      if (!isPaused) setToast({ type: "success", title: t("automation_rules.pause_all.resumed") });
    } catch (error) {
      showErrorToast(t("automation_rules.pause_all.failed"), error, t("client_portal.common.try_again"));
    } finally {
      setIsBusy(false);
    }
  };

  return { settings, isBusy, setPaused };
};

/** Tells everyone that no rule runs, and lets an admin start them again. */
export function AllPausedBanner({ workspaceSlug }: Props) {
  // hooks
  const { t } = useTranslation();
  const formatMoment = useMoment();
  const { settings, isBusy, setPaused } = usePauseAll(workspaceSlug);

  if (!settings?.is_paused) return null;

  return (
    <Banner
      placement="inline"
      variant="warning"
      title={t("automation_rules.pause_all.paused")}
      description={
        settings.paused_by && settings.paused_at
          ? t("automation_rules.pause_all.paused_by", {
              name: settings.paused_by,
              date: formatMoment(settings.paused_at),
            })
          : undefined
      }
      actions={
        settings.can_change ? (
          <Button
            variant="secondary"
            size="md"
            stretch="auto"
            label={t("automation_rules.pause_all.resume")}
            loading={isBusy}
            onClick={() => void setPaused(false)}
          />
        ) : undefined
      }
    />
  );
}

/** Stops every rule at once, for when something goes wrong. */
export function PauseAllButton({ workspaceSlug }: Props) {
  // states
  const [isAsking, setIsAsking] = useState(false);
  // hooks
  const { t } = useTranslation();
  const { settings, isBusy, setPaused } = usePauseAll(workspaceSlug);

  if (!settings?.can_change || settings.is_paused) return null;

  const label = t("automation_rules.pause_all.action");
  const handlePause = async () => {
    await setPaused(true);
    setIsAsking(false);
  };

  return (
    <>
      <ConfirmDialog
        variant="warning"
        isOpen={isAsking}
        title={t("automation_rules.pause_all.title")}
        content={t("automation_rules.pause_all.description")}
        primaryButtonText={{ loading: label, default: label }}
        secondaryButtonText={t("automation_rules.pause_all.keep")}
        isSubmitting={isBusy}
        handleClose={() => setIsAsking(false)}
        handleSubmit={handlePause}
      />
      <Button variant="secondary" size="md" stretch="auto" label={label} onClick={() => setIsAsking(true)} />
    </>
  );
}
