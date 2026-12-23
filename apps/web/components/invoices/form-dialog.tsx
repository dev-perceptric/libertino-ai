/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import type { FormEvent, ReactNode } from "react";
// plane imports
import type { ButtonProps } from "@makeplane/propel/components/button";
import { Button } from "@makeplane/propel/components/button";
import type { DialogContentProps } from "@makeplane/propel/components/dialog";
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
import { useTranslation } from "@plane/i18n";

type TDialogProps = {
  isOpen: boolean;
  onClose: () => void;
  size?: DialogContentProps["size"];
  /** A `DialogForm`. It starts afresh every time the dialog opens. */
  children: ReactNode;
};

export function FormDialog(props: TDialogProps) {
  const { isOpen, onClose, size = "sm", children } = props;

  return (
    <Dialog
      open={isOpen}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent size={size}>{children}</DialogContent>
    </Dialog>
  );
}

type TFormProps = {
  title: string;
  description?: ReactNode;
  submitLabel: string;
  submitVariant?: ButtonProps["variant"];
  isSaving: boolean;
  isDisabled?: boolean;
  /** What went wrong, when it doesn't belong to one field */
  error?: string;
  onSubmit: () => void;
  onCancel: () => void;
  children: ReactNode;
};

/** The title, fields and buttons of a short form in a dialog. */
export function DialogForm(props: TFormProps) {
  const { title, description, submitLabel, submitVariant = "primary", isSaving, isDisabled, error } = props;
  const { onSubmit, onCancel, children } = props;
  // hooks
  const { t } = useTranslation();

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    // It can open from inside another form, which shouldn't hear this
    e.stopPropagation();
    if (!isSaving) onSubmit();
  };

  return (
    <form noValidate onSubmit={handleSubmit} className="flex min-h-0 flex-1 flex-col">
      <DialogMain>
        <DialogHeader>
          <DialogHeading>
            <DialogTitle>{title}</DialogTitle>
            {description && <DialogDescription>{description}</DialogDescription>}
          </DialogHeading>
        </DialogHeader>
        <DialogBody tabIndex={0}>
          <div className="flex flex-col gap-5 pb-1">
            {children}
            {error && (
              <p role="alert" className="text-body-xs-regular text-danger-primary">
                {error}
              </p>
            )}
          </div>
        </DialogBody>
      </DialogMain>
      <DialogActions>
        <Button
          variant="secondary"
          size="md"
          stretch="auto"
          label={t("client_portal.common.cancel")}
          onClick={onCancel}
        />
        <Button
          type="submit"
          variant={submitVariant}
          size="md"
          stretch="auto"
          label={submitLabel}
          loading={isSaving}
          disabled={isDisabled}
        />
      </DialogActions>
    </form>
  );
}
