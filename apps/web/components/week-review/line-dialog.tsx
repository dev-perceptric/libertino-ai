/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useState } from "react";
import type { FormEvent } from "react";
// plane imports
import { Button } from "@makeplane/propel/components/button";
import {
  Dialog,
  DialogActions,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogHeading,
  DialogMain,
  DialogTitle,
} from "@makeplane/propel/components/dialog";
import { SelectField } from "@makeplane/propel/components/select-field";
import { useTranslation } from "@plane/i18n";
import type { TReviewEntry } from "@plane/types";
// components
import { getBudgetLabel } from "@/components/budgets/helper";
import { showTimeError } from "@/components/time-tracking/helper";
import { useEntryPlace } from "@/components/time-tracking/use-entry-place";
// services
import { TimeTrackingService } from "@/services/time-tracking.service";

const timeTrackingService = new TimeTrackingService();

const NO_LINE = "none";

type Props = {
  workspaceSlug: string;
  entry: TReviewEntry;
  onClose: () => void;
  onSaved: () => Promise<unknown>;
};

function LineForm(props: Props) {
  const { workspaceSlug, entry, onClose, onSaved } = props;
  // states
  const [lineId, setLineId] = useState(entry.service_id ?? NO_LINE);
  const [isSaving, setIsSaving] = useState(false);
  // hooks
  const { t } = useTranslation();
  const { choices } = useEntryPlace(
    entry.project_id
      ? { workspaceSlug, projectId: entry.project_id, issueId: entry.issue_id, userId: entry.user_id }
      : undefined,
    entry.date
  );
  // derived values
  const lines = choices?.lines ?? [];
  const isGone = entry.service_id && !lines.some(({ id }) => id === entry.service_id);

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    setIsSaving(true);
    try {
      const service_id = lineId === NO_LINE ? null : lineId;
      if (service_id !== entry.service_id)
        await timeTrackingService.updateEntry(workspaceSlug, entry.id, { service_id });
      await onSaved();
      onClose();
    } catch (error) {
      showTimeError(t("time.form.not_saved"), error, t("time_weeks.week.no_connection"));
      setIsSaving(false);
    }
  };

  return (
    <form noValidate onSubmit={(event) => void handleSubmit(event)} className="flex min-h-0 flex-1 flex-col">
      <DialogMain>
        <DialogHeader>
          <DialogHeading>
            <DialogTitle>{t("time_weeks.review.change_line")}</DialogTitle>
            <DialogDescription>{t("time_weeks.review.hears", { name: entry.user_name })}</DialogDescription>
          </DialogHeading>
        </DialogHeader>
        <DialogBody>
          <div className="pb-1">
            <SelectField
              size="lg"
              label={t("budgets.entry.line")}
              options={[
                { value: NO_LINE, label: t("budgets.entry.none") },
                ...lines.map((line) => ({
                  value: line.id,
                  label: line.name,
                  description: getBudgetLabel(line, lines),
                })),
                // It's on a line that takes no new time
                ...(isGone && entry.service_id
                  ? [{ value: entry.service_id, label: entry.line_name ?? "", description: entry.budget_name ?? "" }]
                  : []),
              ]}
              value={lineId}
              onValueChange={(value) => setLineId(value ?? NO_LINE)}
            />
          </div>
        </DialogBody>
      </DialogMain>
      <DialogActions>
        <Button variant="secondary" size="md" stretch="auto" label={t("time.form.cancel")} onClick={onClose} />
        <Button
          type="submit"
          variant="primary"
          size="md"
          stretch="auto"
          label={t("time_weeks.common.save")}
          loading={isSaving}
        />
      </DialogActions>
    </form>
  );
}

/** Puts an entry on the right line, so it doesn't have to go back for that. */
export function LineDialog(props: Props & { isOpen: boolean }) {
  const { isOpen, ...formProps } = props;

  return (
    <Dialog open={isOpen} onOpenChange={(open) => !open && formProps.onClose()}>
      <DialogContent size="xs">
        <LineForm {...formProps} />
      </DialogContent>
    </Dialog>
  );
}
