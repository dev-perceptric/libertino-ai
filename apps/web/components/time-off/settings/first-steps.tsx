/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useState } from "react";
// plane imports
import { Button } from "@makeplane/propel/components/button";
import { useTranslation } from "@plane/i18n";
// hooks
import { useTimeOffKindSettings, useTimeOffSettings } from "@/hooks/use-time-off";
import { useLocalStorage } from "@plane/hooks";
// local imports
import { SetupWizard } from "./setup-wizard";

type Props = {
  workspaceSlug: string;
  /** False while something else is open, such as a request from a link. */
  canOpen?: boolean;
};

/** For admins, until time off is set up: the questions once by themselves, and after that a line to get back to them. */
export function FirstSteps(props: Props) {
  const { workspaceSlug, canOpen = true } = props;
  // states
  const [isAsked, setIsAsked] = useState(false);
  const { storedValue: wasSeen, setValue: setWasSeen } = useLocalStorage(`time-off-setup-${workspaceSlug}`, false);
  // hooks
  const { data: settings } = useTimeOffSettings(workspaceSlug, true);
  const { data: kinds } = useTimeOffKindSettings(workspaceSlug, true);
  const { t } = useTranslation();
  // derived values
  const limited = kinds?.filter(({ has_limit, is_archived }) => has_limit && !is_archived) ?? [];
  const kind = limited.find(({ preset }) => preset === "holiday") ?? limited[0];
  if (!settings || !kind || settings.is_set_up) return null;

  const close = () => {
    setIsAsked(false);
    setWasSeen(true);
  };

  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-subtle bg-layer-1 px-4 py-3">
        <p className="min-w-0 text-body-xs-regular break-words text-primary">{t("time_off.setup.line")}</p>
        <Button
          variant="secondary"
          size="md"
          stretch="auto"
          label={t("time_off.setup.action")}
          onClick={() => setIsAsked(true)}
        />
      </div>
      <SetupWizard
        workspaceSlug={workspaceSlug}
        settings={settings}
        kind={kind}
        isOpen={isAsked || (canOpen && !wasSeen)}
        onClose={close}
      />
    </>
  );
}
