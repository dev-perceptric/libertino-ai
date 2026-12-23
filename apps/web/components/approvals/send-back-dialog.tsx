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
  DialogHeader,
  DialogHeading,
  DialogMain,
  DialogTitle,
} from "@makeplane/propel/components/dialog";
import { TextAreaField } from "@makeplane/propel/components/text-area-field";
import { useTranslation } from "@plane/i18n";

type Props = {
  /** How many get the note. */
  count: number;
  onClose: () => void;
  onSend: (note: string) => Promise<void>;
};

function SendBackForm(props: Props) {
  const { count, onClose, onSend } = props;
  // states
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | undefined>();
  const [isSending, setIsSending] = useState(false);
  // hooks
  const { t } = useTranslation();

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!note.trim()) {
      setError(t("approvals.back.note_required"));
      return;
    }
    setIsSending(true);
    try {
      await onSend(note.trim());
    } finally {
      setIsSending(false);
    }
  };

  return (
    <form noValidate onSubmit={(e) => void handleSubmit(e)} className="flex min-h-0 flex-1 flex-col">
      <DialogMain>
        <DialogHeader>
          <DialogHeading>
            <DialogTitle>{t("approvals.back.title")}</DialogTitle>
          </DialogHeading>
        </DialogHeader>
        <DialogBody tabIndex={0}>
          <div className="pb-1">
            <TextAreaField
              size="lg"
              name="note"
              autoResize
              maxRows={10}
              maxLength={2000}
              required
              label={t("approvals.back.note")}
              hint={t(count > 1 ? "approvals.back.hint_many" : "approvals.back.hint")}
              value={note}
              error={error}
              onChange={(e) => {
                setNote(e.target.value);
                setError(undefined);
              }}
            />
          </div>
        </DialogBody>
      </DialogMain>
      <DialogActions>
        <Button
          variant="secondary"
          size="lg"
          stretch="auto"
          label={t("client_portal.common.cancel")}
          onClick={onClose}
        />
        <Button
          type="submit"
          variant="primary"
          size="lg"
          stretch="auto"
          label={t("approvals.send_back")}
          loading={isSending}
        />
      </DialogActions>
    </form>
  );
}

/** Asks what should change before something goes back to the person who asked. */
export function SendBackDialog(props: Props & { isOpen: boolean }) {
  const { isOpen, ...formProps } = props;

  return (
    <Dialog
      open={isOpen}
      onOpenChange={(open) => {
        if (!open) formProps.onClose();
      }}
    >
      <DialogContent size="sm">
        <SendBackForm {...formProps} />
      </DialogContent>
    </Dialog>
  );
}
