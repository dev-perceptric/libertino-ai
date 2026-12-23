/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useState } from "react";
// plane imports
import { Dialog, DialogContent } from "@makeplane/propel/components/dialog";
import { SwitchField } from "@makeplane/propel/components/switch-field";
import { useTranslation } from "@plane/i18n";
import type { TPlanSettings } from "@plane/types";
// services
import { PlanningService } from "@/services/planning.service";
// local imports
import { PlanForm } from "./hand-over-dialog";
import type { TPlanChange } from "./use-plan-change";

const planningService = new PlanningService();

type Props = {
  workspaceSlug: string;
  settings: TPlanSettings;
  changes: TPlanChange;
  onClose: () => void;
};

function SettingsForm(props: Props) {
  const { workspaceSlug, settings, changes, onClose } = props;
  // states
  const [values, setValues] = useState(settings);
  // hooks
  const { t } = useTranslation();

  const handleSubmit = async () => {
    try {
      await planningService.updateSettings(workspaceSlug, values);
      await changes.reload();
      return true;
    } catch (error) {
      changes.fail(error);
      return false;
    }
  };

  return (
    <PlanForm
      title={t("planning.settings.title")}
      action={t("client_portal.common.save")}
      onSubmit={handleSubmit}
      onClose={onClose}
    >
      <div className="-mx-2 flex flex-col gap-4">
        <SwitchField
          switchSize="md"
          size="lg"
          label={t("planning.settings.book_self")}
          description={t("planning.settings.book_self_about")}
          checked={values.can_book_self}
          onCheckedChange={(can_book_self) => setValues({ ...values, can_book_self })}
        />
        <SwitchField
          switchSize="md"
          size="lg"
          label={t("planning.settings.maybe")}
          description={t("planning.settings.maybe_about")}
          checked={values.shows_maybe}
          onCheckedChange={(shows_maybe) => setValues({ ...values, shows_maybe })}
        />
      </div>
    </PlanForm>
  );
}

/** What everyone in the workspace can do and see here. Only for admins. */
export function SettingsDialog(props: Props & { isOpen: boolean }) {
  const { isOpen, ...form } = props;

  return (
    <Dialog open={isOpen} onOpenChange={(open) => !open && form.onClose()}>
      <DialogContent size="xs">
        <SettingsForm {...form} />
      </DialogContent>
    </Dialog>
  );
}
