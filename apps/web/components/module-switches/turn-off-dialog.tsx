/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

// plane imports
import { ConfirmDialog } from "@plane/blocks/dialog";
import { useTranslation } from "@plane/i18n";
import type { TModule } from "@plane/types";
// local imports
import { useModuleNames } from "./use-module-names";

type Props = {
  /** The one to turn off. Closed without one. */
  module: TModule | undefined;
  isSaving: boolean;
  onClose: () => void;
  onConfirm: () => Promise<void>;
};

/** Says what disappears before a module is turned off. */
export function TurnOffDialog(props: Props) {
  const { module, isSaving, onClose, onConfirm } = props;
  // hooks
  const { t } = useTranslation();
  const getNames = useModuleNames();

  return (
    <ConfirmDialog
      isOpen={Boolean(module)}
      variant="primary"
      title={t("module_switches.turn_off.title", { module: module ? getNames([module.key]) : "" })}
      content={
        <span className="flex flex-col gap-2">
          <span>{t("module_switches.turn_off.description")}</span>
          {module?.key === "clients" && <span>{t("module_switches.turn_off.portal")}</span>}
          {module && module.needed_by.length > 0 && (
            <span>{t("module_switches.turn_off.needed_by", { modules: getNames(module.needed_by) })}</span>
          )}
        </span>
      }
      primaryButtonText={{
        loading: t("module_switches.turn_off.action"),
        default: t("module_switches.turn_off.action"),
      }}
      secondaryButtonText={t("client_portal.common.cancel")}
      isSubmitting={isSaving}
      handleClose={onClose}
      handleSubmit={onConfirm}
    />
  );
}
