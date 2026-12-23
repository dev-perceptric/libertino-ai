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
import { TextAreaField } from "@makeplane/propel/components/text-area-field";
import { useTranslation } from "@plane/i18n";
// components
import { showTimeError } from "@/components/time-tracking/helper";

const LONGEST_REASON = 500;

type Props = {
  title: string;
  description?: string;
  label: string;
  /** Says that the reason is missing. */
  missing: string;
  action: string;
  failedTitle: string;
  onClose: () => void;
  onSave: (reason: string) => Promise<void>;
};

function ReasonForm(props: Props) {
  const { title, description, label, missing, action, failedTitle, onClose, onSave } = props;
  // states
  const [reason, setReason] = useState("");
  const [isChecked, setIsChecked] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  // hooks
  const { t } = useTranslation();

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    setIsChecked(true);
    if (!reason.trim()) return;
    setIsSaving(true);
    try {
      await onSave(reason.trim());
      onClose();
    } catch (error) {
      showTimeError(failedTitle, error, t("time_weeks.week.no_connection"));
      setIsSaving(false);
    }
  };

  return (
    <form noValidate onSubmit={(event) => void handleSubmit(event)} className="flex min-h-0 flex-1 flex-col">
      <DialogMain>
        <DialogHeader>
          <DialogHeading>
            <DialogTitle>{title}</DialogTitle>
            {description && <DialogDescription>{description}</DialogDescription>}
          </DialogHeading>
        </DialogHeader>
        <DialogBody>
          <div className="pb-1">
            <TextAreaField
              size="lg"
              name="reason"
              autoResize
              maxRows={8}
              maxLength={LONGEST_REASON}
              required
              label={label}
              value={reason}
              error={isChecked && !reason.trim() ? missing : undefined}
              onChange={(event) => setReason(event.target.value)}
            />
          </div>
        </DialogBody>
      </DialogMain>
      <DialogActions>
        <Button variant="secondary" size="md" stretch="auto" label={t("time.form.cancel")} onClick={onClose} />
        <Button type="submit" variant="primary" size="md" stretch="auto" label={action} loading={isSaving} />
      </DialogActions>
    </form>
  );
}

/** Asks why, before hours go back to the person who logged them. */
export function ReasonDialog(props: Props & { isOpen: boolean }) {
  const { isOpen, ...formProps } = props;

  return (
    <Dialog open={isOpen} onOpenChange={(open) => !open && formProps.onClose()}>
      <DialogContent size="xs">
        <ReasonForm {...formProps} />
      </DialogContent>
    </Dialog>
  );
}
