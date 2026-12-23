/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useState } from "react";
// plane imports
import { Button } from "@makeplane/propel/components/button";
import { setToast } from "@plane/blocks/toast";
import { useTranslation } from "@plane/i18n";
// components
import { showErrorToast } from "@/components/client-portal/team/helper";
// hooks
import { useMySums, useSick, useTimeOffKinds } from "@/hooks/use-time-off";
// services
import { TimeOffService } from "@/services/time-off.service";
// local imports
import { addDays } from "./helper";
import { useReloadAll } from "./use-reload";

const timeOffService = new TimeOffService();

type Props = {
  workspaceSlug: string;
  /** The whole width, for phones. */
  isWide?: boolean;
};

/** One tap to say they're sick today. No question, and a way back right after. */
export function SickButton(props: Props) {
  const { workspaceSlug, isWide } = props;
  // states
  const [isSaving, setIsSaving] = useState(false);
  // hooks
  const { data: kinds } = useTimeOffKinds(workspaceSlug);
  const { data: sums } = useMySums(workspaceSlug);
  const { data: open } = useSick(workspaceSlug);
  const reload = useReloadAll(workspaceSlug);
  const { t } = useTranslation();
  // derived values
  const asks = sums?.asks ?? [];
  const canCallIn = kinds?.some(({ preset }) => preset === "sick");

  const handleUndo = async (firstDay: string) => {
    try {
      // A last day before the first one means it never was
      await timeOffService.endSick(workspaceSlug, addDays(firstDay, -1));
      setToast({ type: "success", title: t("time_off.sick.undone") });
      await reload();
    } catch (error) {
      showErrorToast(t("time_off.not_saved"), error, t("client_portal.common.try_again"));
    }
  };

  const handleSick = async () => {
    setIsSaving(true);
    try {
      const saved = await timeOffService.startSick(workspaceSlug);
      setToast({
        type: "success",
        title: t("time_off.sick.done"),
        message: asks.length > 0 ? t("time_off.sick.told", { names: asks.join(", ") }) : undefined,
        actionItems: [{ label: t("time_off.sick.undo"), onClick: () => void handleUndo(saved.first_day) }],
      });
      await reload();
    } catch (error) {
      showErrorToast(t("time_off.not_saved"), error, t("client_portal.common.try_again"));
    } finally {
      setIsSaving(false);
    }
  };

  // Undefined: not loaded yet, so it could still be there
  if (!canCallIn || open !== null) return null;
  return (
    <Button
      variant="secondary"
      size={isWide ? "lg" : "md"}
      stretch={isWide ? "full" : "auto"}
      label={t("time_off.sick.action")}
      loading={isSaving}
      onClick={() => void handleSick()}
    />
  );
}
