/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import type { FormEvent, ReactNode } from "react";
import { useState } from "react";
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
import { useTranslation } from "@plane/i18n";
import type { TBulkChangeInput, TSkippedWorkItems } from "@plane/types";
// hooks
import { useBulkChange } from "@/hooks/use-bulk-change";
// local imports
import { SkippedList } from "./skipped-list";

/** What the server says when it can't make a change. */
export type TBulkError = { error?: string; skipped?: TSkippedWorkItems[] };

export type TBulkDialogProps = {
  workspaceSlug: string;
  issueIds: string[];
  /** The projects these work items are in. */
  projectIds: string[];
  onClose: () => void;
  /** Called once the change is made, or on its way. */
  onDone: () => void;
};

export type TBulkDialogFrameProps = TBulkDialogProps & { isOpen: boolean; onClosed: () => void };

type TBulkSubmit = {
  isSubmitting: boolean;
  error: TBulkError | undefined;
  /** For when the choices change, and the error doesn't fit anymore. */
  clearError: () => void;
  submit: (input: TBulkChangeInput) => Promise<void>;
};

export const useBulkSubmit = ({ workspaceSlug, issueIds, onDone }: TBulkDialogProps): TBulkSubmit => {
  // states
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<TBulkError | undefined>();
  // hooks
  const { run } = useBulkChange(workspaceSlug);

  const submit = async (input: TBulkChangeInput): Promise<void> => {
    setIsSubmitting(true);
    setError(undefined);
    try {
      await run(issueIds, input);
      onDone();
    } catch (submitError) {
      setError((submitError as TBulkError | undefined) ?? {});
      setIsSubmitting(false);
    }
  };

  return { isSubmitting, error, clearError: () => setError(undefined), submit };
};

type Props = {
  title: string;
  description?: string;
  submitLabel: string;
  canSubmit: boolean;
  isSubmitting: boolean;
  error: TBulkError | undefined;
  onSubmit: () => void;
  onClose: () => void;
  children: ReactNode;
};

/** The frame of every dialog that changes many work items. It stays open when something goes wrong. */
export function BulkDialogForm(props: Props) {
  const { title, description, submitLabel, canSubmit, isSubmitting, error, onSubmit, onClose, children } = props;
  // plane hooks
  const { t } = useTranslation();

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (canSubmit && !isSubmitting) onSubmit();
  };

  return (
    <form onSubmit={handleSubmit} noValidate className="flex min-h-0 flex-1 flex-col">
      <DialogMain>
        <DialogHeader>
          <DialogHeading>
            <DialogTitle>{title}</DialogTitle>
            {description && <DialogDescription>{description}</DialogDescription>}
          </DialogHeading>
        </DialogHeader>
        <DialogBody tabIndex={0}>
          <div className="flex flex-col gap-5">
            {children}
            {error && (
              <div role="alert" className="flex flex-col gap-2">
                <p className="text-body-xs-regular text-danger-primary">
                  {error.error ?? `${t("bulk_changes.common.failed")}. ${t("bulk_changes.common.check_connection")}`}
                </p>
                {error.skipped && <SkippedList skipped={error.skipped} />}
              </div>
            )}
          </div>
        </DialogBody>
      </DialogMain>
      <DialogActions>
        <Button
          variant="secondary"
          size="md"
          stretch="auto"
          label={t("bulk_changes.common.cancel")}
          onClick={onClose}
        />
        <Button
          type="submit"
          variant="primary"
          size="md"
          stretch="auto"
          label={submitLabel}
          loading={isSubmitting}
          disabled={!canSubmit}
        />
      </DialogActions>
    </form>
  );
}

/** Its content starts over every time it opens. */
export function BulkDialog(props: {
  isOpen: boolean;
  onClose: () => void;
  /** Called when it's gone from the screen. */
  onClosed: () => void;
  children: ReactNode;
}) {
  const { isOpen, onClose, onClosed, children } = props;

  return (
    <Dialog
      open={isOpen}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      onOpenChangeComplete={(open) => {
        if (!open) onClosed();
      }}
    >
      <DialogContent size="md">{children}</DialogContent>
    </Dialog>
  );
}
