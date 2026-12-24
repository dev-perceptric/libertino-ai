/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useRef, useState } from "react";
// plane imports
import { Button } from "@makeplane/propel/components/button";
import { Icon } from "@makeplane/propel/components/icon";
import { IconButton } from "@makeplane/propel/components/icon-button";
import { SelectField } from "@makeplane/propel/components/select-field";
import { SwitchField } from "@makeplane/propel/components/switch-field";
import { TextAreaField } from "@makeplane/propel/components/text-area-field";
import { AttachOutline, CloseOutline } from "@makeplane/propel/icons";
import { setToast } from "@plane/blocks/toast";
import { useTranslation } from "@plane/i18n";
import type { TProposal, TProposalProblem } from "@plane/types";
import { convertBytesToSize } from "@plane/utils";
// components
import { DialogForm, FormDialog } from "@/components/invoices/form-dialog";
// hooks
import { useFileSize } from "@/hooks/use-file-size";
import { proposalService } from "@/hooks/use-proposals";

const MAX_NOTE = 5000;
const FIELDS = ["contact_id", "note", "file_id"] as const;
type TField = (typeof FIELDS)[number];
type TErrors = Partial<Record<TField | "form", string>>;

type TFile = { id: string; name: string };

type Props = {
  workspaceSlug: string;
  proposal: TProposal;
  isOpen: boolean;
  onRecorded: (proposal: TProposal) => void;
  onClose: () => void;
};

function RecordForm({ workspaceSlug, proposal, onRecorded, onClose }: Omit<Props, "isOpen">) {
  const { contacts } = proposal;
  // states
  const [contactId, setContactId] = useState(contacts.find(({ is_main }) => is_main)?.id ?? "");
  const [note, setNote] = useState("");
  const [file, setFile] = useState<TFile | undefined>();
  const [tellsClient, setTellsClient] = useState(true);
  const [errors, setErrors] = useState<TErrors>({});
  const [isUploading, setIsUploading] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  // refs
  const inputRef = useRef<HTMLInputElement>(null);
  // hooks
  const { maxFileSize } = useFileSize();
  const { t } = useTranslation();
  // derived values
  const contact = contacts.find(({ id }) => id === contactId);

  const handlePick = async (picked: File | undefined): Promise<void> => {
    // The same file can be picked again
    if (inputRef.current) inputRef.current.value = "";
    if (!picked) return;
    if (picked.size > maxFileSize) {
      setErrors({ file_id: t("proposals.record.file_too_big", { size: convertBytesToSize(maxFileSize) }) });
      return;
    }
    setErrors({});
    setIsUploading(true);
    try {
      setFile(await proposalService.upload(workspaceSlug, proposal.id, picked));
    } catch (problem) {
      const { error } = (problem ?? {}) as TProposalProblem;
      setErrors({ file_id: error ?? t("proposals.record.file_failed") });
    }
    setIsUploading(false);
  };

  const check = (): TErrors => ({
    ...(!contactId && { contact_id: t("proposals.record.who_missing") }),
    ...(!note.trim() && { note: t("proposals.record.note_missing") }),
  });

  const handleSubmit = async (): Promise<void> => {
    const found = check();
    setErrors(found);
    if (Object.keys(found).length) return;
    setIsSaving(true);
    try {
      const answer = await proposalService.recordYes(workspaceSlug, proposal.id, {
        contact_id: contactId,
        note: note.trim(),
        file_id: file?.id ?? null,
        tells_client: tellsClient,
      });
      setToast({ type: "success", title: t("proposals.record.done") });
      onRecorded(answer);
      onClose();
      return;
    } catch (problem) {
      const { error, field } = (problem ?? {}) as TProposalProblem;
      const place = FIELDS.find((name) => name === field) ?? "form";
      setErrors({ [place]: error ?? t("client_portal.common.try_again") });
    }
    setIsSaving(false);
  };

  return (
    <DialogForm
      title={t("proposals.record.title")}
      description={t("proposals.record.text")}
      submitLabel={t("proposals.record.submit")}
      isSaving={isSaving}
      isDisabled={isUploading}
      error={errors.form}
      onSubmit={() => void handleSubmit()}
      onCancel={onClose}
    >
      <div data-wrong={errors.contact_id ? "" : undefined}>
        <SelectField
          size="lg"
          label={t("proposals.record.who")}
          placeholder={t("proposals.record.who_placeholder")}
          options={contacts.map(({ id, name, email }) => ({ value: id, label: name || email }))}
          value={contactId || null}
          error={errors.contact_id}
          onValueChange={(id) => {
            setContactId(id ?? "");
            setErrors({});
          }}
        />
      </div>
      <TextAreaField
        size="lg"
        name="note"
        autoResize
        rows={2}
        maxRows={6}
        maxLength={MAX_NOTE}
        label={t("proposals.record.note")}
        hint={t("proposals.record.note_hint")}
        value={note}
        error={errors.note}
        onChange={(e) => {
          setNote(e.target.value);
          setErrors({});
        }}
      />
      <div data-wrong={errors.file_id ? "" : undefined} className="flex flex-col items-start gap-2">
        <span className="text-body-sm-medium text-primary">{t("proposals.record.file")}</span>
        <span className="text-body-xs-regular text-tertiary">{t("proposals.record.file_hint")}</span>
        {file ? (
          <span className="flex w-full items-center gap-2 text-body-sm-regular text-secondary">
            <AttachOutline className="size-4 shrink-0 text-tertiary" />
            <span className="min-w-0 truncate" title={file.name}>
              {file.name}
            </span>
            <IconButton
              variant="ghost"
              size="sm"
              aria-label={t("proposals.record.file_remove", { name: file.name })}
              icon={<Icon icon={CloseOutline} />}
              onClick={() => setFile(undefined)}
            />
          </span>
        ) : (
          <Button
            variant="secondary"
            size="md"
            stretch="auto"
            icon={<Icon icon={AttachOutline} />}
            label={t("proposals.record.file_add")}
            loading={isUploading}
            onClick={() => inputRef.current?.click()}
          />
        )}
        <input
          ref={inputRef}
          type="file"
          className="hidden"
          tabIndex={-1}
          aria-label={t("proposals.record.file_add")}
          onChange={(e) => void handlePick(e.target.files?.[0])}
        />
        {errors.file_id && (
          <p role="alert" className="text-caption-md-regular text-danger-primary">
            {errors.file_id}
          </p>
        )}
      </div>
      {contact && (
        <SwitchField
          size="lg"
          switchSize="sm"
          label={t("proposals.record.tells", { name: contact.name || contact.email })}
          checked={tellsClient}
          onCheckedChange={setTellsClient}
        />
      )}
    </DialogForm>
  );
}

/** For a client who agreed on the phone, by email or on paper. It wins the deal like their own yes would. */
export function RecordYesDialog({ isOpen, ...props }: Props) {
  return (
    <FormDialog isOpen={isOpen} onClose={props.onClose}>
      <RecordForm {...props} />
    </FormDialog>
  );
}
