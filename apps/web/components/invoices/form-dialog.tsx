/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import type { FormEvent, ReactNode } from "react";
import { useEffect, useRef } from "react";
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

/** A field marks itself. What isn't one input, such as a day, gets `data-wrong` around it. */
const WRONG_FIELD = "[aria-invalid=true], [data-wrong] button";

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
  /** More to know about what went wrong. Like the error, it stays in view above the buttons. */
  notice?: ReactNode;
  onSubmit: () => void;
  onCancel: () => void;
  children: ReactNode;
};

/** The title, fields and buttons of a short form in a dialog. */
export function DialogForm(props: TFormProps) {
  const { title, description, submitLabel, submitVariant = "primary", isSaving, isDisabled, error, notice } = props;
  const { onSubmit, onCancel, children } = props;
  // refs
  const formRef = useRef<HTMLFormElement>(null);
  const isSubmitted = useRef(false);
  // hooks
  const { t } = useTranslation();

  // What's wrong with a field can be out of view, so go there. The server may say it after a while
  useEffect(() => {
    if (!isSubmitted.current || isSaving) return;
    isSubmitted.current = false;
    formRef.current?.querySelector<HTMLElement>(WRONG_FIELD)?.focus();
  });

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    // It can open from inside another form, which shouldn't hear this
    e.stopPropagation();
    if (isSaving) return;
    isSubmitted.current = true;
    onSubmit();
  };

  return (
    <form ref={formRef} noValidate onSubmit={handleSubmit} className="flex min-h-0 flex-1 flex-col">
      <DialogMain>
        <DialogHeader>
          <DialogHeading>
            <DialogTitle>{title}</DialogTitle>
            {description && <DialogDescription>{description}</DialogDescription>}
          </DialogHeading>
        </DialogHeader>
        <DialogBody>
          <div className="flex flex-col gap-5 pb-1">{children}</div>
        </DialogBody>
        {(error || notice) && (
          <div className="flex shrink-0 flex-col gap-3">
            {error && (
              <p role="alert" className="text-body-xs-regular text-danger-primary">
                {error}
              </p>
            )}
            {notice}
          </div>
        )}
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
