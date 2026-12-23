/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useState } from "react";
// plane imports
import { Switch } from "@makeplane/propel/components/switch";
import { ConfirmDialog } from "@plane/blocks/dialog";
import { useTranslation } from "@plane/i18n";
import type { TApprovalKind } from "@plane/types";
// components
import { SettingsControlItem } from "@/components/settings/control-item";

type Props = {
  kinds: TApprovalKind[];
  onSwitch: (kind: string, isOn: boolean) => Promise<void>;
};

/** What needs a yes before it counts. */
export function ApprovalKinds(props: Props) {
  const { kinds, onSwitch } = props;
  // states
  const [turningOff, setTurningOff] = useState<TApprovalKind | undefined>();
  const [turningOn, setTurningOn] = useState<TApprovalKind | undefined>();
  const [isSaving, setIsSaving] = useState(false);
  // hooks
  const { t } = useTranslation();

  const getName = (kind: TApprovalKind) => t(`approvals.kinds.${kind.kind}`);
  const getDescription = (kind: TApprovalKind) => {
    if (!kind.can_switch) return t("approvals.settings.kind_always");
    return t(kind.is_on ? "approvals.settings.kind_on" : "approvals.settings.kind_off");
  };

  const save = async (kind: TApprovalKind, isOn: boolean) => {
    setIsSaving(true);
    try {
      await onSwitch(kind.kind, isOn);
      setTurningOff(undefined);
      setTurningOn(undefined);
    } finally {
      setIsSaving(false);
    }
  };

  const flip = (kind: TApprovalKind, isOn: boolean) => {
    if (!isOn && kind.waiting > 0) setTurningOff(kind);
    // Weeks from before are approved right away, and that can't be undone
    else if (isOn && kind.kind === "time") setTurningOn(kind);
    else void save(kind, isOn);
  };

  return (
    <section className="flex flex-col gap-3">
      <h4 className="text-body-sm-semibold text-primary">{t("approvals.settings.kinds")}</h4>
      <div className="flex flex-col divide-y divide-subtle border-y border-subtle">
        {kinds.map((kind) => (
          <SettingsControlItem
            key={kind.kind}
            title={getName(kind)}
            description={getDescription(kind)}
            control={
              kind.can_switch && (
                <Switch
                  size="sm"
                  checked={kind.is_on}
                  disabled={isSaving}
                  onCheckedChange={(checked) => flip(kind, checked)}
                />
              )
            }
          />
        ))}
      </div>
      <ConfirmDialog
        isOpen={Boolean(turningOff)}
        variant="primary"
        title={t("approvals.settings.turn_off", { kind: turningOff ? getName(turningOff) : "" })}
        content={t("approvals.settings.turn_off_waiting", { count: turningOff?.waiting ?? 0 })}
        primaryButtonText={{
          loading: t("module_switches.turn_off.action"),
          default: t("module_switches.turn_off.action"),
        }}
        secondaryButtonText={t("client_portal.common.cancel")}
        isSubmitting={isSaving}
        handleClose={() => setTurningOff(undefined)}
        handleSubmit={async () => {
          if (turningOff) await save(turningOff, false);
        }}
      />
      <ConfirmDialog
        isOpen={Boolean(turningOn)}
        variant="primary"
        title={t("time_weeks.settings.turn_on_title")}
        content={t("time_weeks.settings.turn_on_about")}
        primaryButtonText={{ loading: t("time_weeks.settings.turn_on"), default: t("time_weeks.settings.turn_on") }}
        secondaryButtonText={t("client_portal.common.cancel")}
        isSubmitting={isSaving}
        handleClose={() => setTurningOn(undefined)}
        handleSubmit={async () => {
          if (turningOn) await save(turningOn, true);
        }}
      />
    </section>
  );
}
