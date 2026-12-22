/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useRef, useState } from "react";
import type { FormEvent } from "react";
import { observer } from "mobx-react";
// plane imports
import { Button } from "@makeplane/propel/components/button";
import { Checkbox } from "@makeplane/propel/components/checkbox";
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
import { Icon } from "@makeplane/propel/components/icon";
import { IconButton } from "@makeplane/propel/components/icon-button";
import { InputField } from "@makeplane/propel/components/input-field";
import { TextAreaField } from "@makeplane/propel/components/text-area-field";
import { AddOutline, AttachOutline, DeleteOutline } from "@makeplane/propel/icons";
import { setToast } from "@plane/blocks/toast";
import { useTranslation } from "@plane/i18n";
import type { TWorkItemClient } from "@plane/types";
import { convertBytesToSize } from "@plane/utils";
// hooks
import { useInstance } from "@/hooks/store/use-instance";
import { useIssueDetail } from "@/hooks/store/use-issue-detail";
// services
import { ClientsService } from "@/services/client-portal";
// local imports
import { showErrorToast } from "./helper";

const clientsService = new ClientsService();

const MAX_FILES = 10;
const DEFAULT_FILE_SIZE_LIMIT = 10 * 1024 * 1024;

type Props = {
  workspaceSlug: string;
  projectId: string;
  issueId: string;
  companyName: string;
  version: number;
  onClose: () => void;
  onSent: (data: TWorkItemClient) => void;
};

type TDraftLink = { id: number; url: string; title: string };

const SendReviewForm = observer(function SendReviewForm(props: Props) {
  const { workspaceSlug, projectId, issueId, companyName, version, onClose, onSent } = props;
  // refs
  const inputRef = useRef<HTMLInputElement>(null);
  const lastLinkId = useRef(0);
  // states
  const [note, setNote] = useState("");
  const [fileIds, setFileIds] = useState<string[]>([]);
  const [links, setLinks] = useState<TDraftLink[]>([]);
  const [linkErrors, setLinkErrors] = useState<Record<number, string>>({});
  const [isUploading, setIsUploading] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  // store hooks
  const { config } = useInstance();
  const {
    createAttachment,
    attachment: { getAttachmentsByIssueId, getAttachmentById },
  } = useIssueDetail();
  // plane hooks
  const { t } = useTranslation();
  // derived values
  const attachmentIds = getAttachmentsByIssueId(issueId) ?? [];
  const fileSizeLimit = config?.file_size_limit ?? DEFAULT_FILE_SIZE_LIMIT;
  const limit = convertBytesToSize(fileSizeLimit);
  const isEmpty = !note.trim() && fileIds.length === 0 && links.every((link) => !link.url.trim());

  const toggleFile = (id: string, isPicked: boolean) =>
    setFileIds((current) => (isPicked ? [...current, id] : current.filter((fileId) => fileId !== id)));

  const handleUpload = async (files: File[]) => {
    setIsUploading(true);
    for (const file of files) {
      if (file.size > fileSizeLimit) {
        setToast({
          type: "error",
          title: t("client_portal.files.upload_failed"),
          message: t("client_portal.files.too_big", { name: file.name, limit }),
        });
        continue;
      }
      try {
        // One at a time, so the list keeps the order the files were picked in
        // oxlint-disable-next-line no-await-in-loop
        const attachment = await createAttachment(workspaceSlug, projectId, issueId, file);
        toggleFile(attachment.id, true);
      } catch (error) {
        showErrorToast(t("client_portal.files.upload_failed"), error, t("client_portal.common.try_again"));
      }
    }
    setIsUploading(false);
  };

  const changeLink = (id: number, changes: Partial<TDraftLink>) => {
    setLinks((current) => current.map((link) => (link.id === id ? Object.assign({}, link, changes) : link)));
    setLinkErrors((current) => ({ ...current, [id]: "" }));
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    // The dialog sits inside the work item, whose own forms shouldn't hear this
    e.stopPropagation();
    const filledLinks = links
      .filter((link) => link.url.trim())
      .map(({ id, url, title }) => ({
        id,
        title: title.trim(),
        url: /^https?:\/\//i.test(url.trim()) ? url.trim() : `https://${url.trim()}`,
      }));
    const invalid = filledLinks.filter(({ url }) => !URL.canParse(url) || !new URL(url).hostname.includes("."));
    if (invalid.length > 0) {
      setLinkErrors(Object.fromEntries(invalid.map(({ id }) => [id, t("client_portal.review.link_invalid")])));
      return;
    }
    setIsSubmitting(true);
    try {
      const data = await clientsService.sendForReview(workspaceSlug, projectId, issueId, {
        note: note.trim(),
        file_ids: fileIds,
        links: filledLinks.map(({ title, url }) => ({ title: title || url, url })),
      });
      setToast({
        type: "success",
        title: t("client_portal.review.sent_toast", { version }),
        message: t("client_portal.review.sent_toast_message", { company: companyName }),
      });
      onSent(data);
    } catch (error) {
      showErrorToast(t("client_portal.review.not_sent"), error, t("client_portal.common.try_again"));
      setIsSubmitting(false);
    }
  };

  return (
    <form onSubmit={(e) => void handleSubmit(e)} noValidate className="flex min-h-0 flex-1 flex-col">
      <DialogMain>
        <DialogHeader>
          <DialogHeading>
            <DialogTitle>{t("client_portal.review.send_title", { version, company: companyName })}</DialogTitle>
            <DialogDescription>{t("client_portal.review.send_description")}</DialogDescription>
          </DialogHeading>
        </DialogHeader>
        <DialogBody tabIndex={0}>
          <div className="flex flex-col gap-5">
            <TextAreaField
              size="lg"
              label={t("client_portal.review.note")}
              placeholder={t("client_portal.review.note_placeholder")}
              autoResize
              rows={3}
              maxRows={10}
              maxLength={10000}
              value={note}
              onChange={(e) => setNote(e.target.value)}
            />
            <fieldset className="flex flex-col gap-2">
              <legend className="mb-1 text-body-sm-medium text-primary">{t("client_portal.review.files")}</legend>
              {attachmentIds.map((id) => {
                const attachment = getAttachmentById(id);
                if (!attachment) return null;
                const isPicked = fileIds.includes(id);
                return (
                  <label
                    key={id}
                    className="flex cursor-pointer items-center gap-2 text-body-xs-regular text-secondary"
                  >
                    <Checkbox
                      checked={isPicked}
                      disabled={!isPicked && fileIds.length >= MAX_FILES}
                      onCheckedChange={(checked) => toggleFile(id, Boolean(checked))}
                    />
                    <span className="truncate">{attachment.attributes.name}</span>
                    <span className="shrink-0 text-caption-md-regular text-placeholder">
                      {convertBytesToSize(attachment.attributes.size)}
                    </span>
                  </label>
                );
              })}
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                <input
                  ref={inputRef}
                  type="file"
                  multiple
                  hidden
                  onChange={(e) => {
                    const files = Array.from(e.target.files ?? []).slice(0, MAX_FILES - fileIds.length);
                    e.target.value = "";
                    if (files.length > 0) void handleUpload(files);
                  }}
                />
                <Button
                  variant="secondary"
                  size="md"
                  stretch="auto"
                  icon={<Icon icon={AttachOutline} />}
                  label={isUploading ? t("client_portal.files.uploading") : t("client_portal.files.add")}
                  loading={isUploading}
                  disabled={fileIds.length >= MAX_FILES}
                  onClick={() => inputRef.current?.click()}
                />
                <span className="text-caption-md-regular text-tertiary">
                  {t("client_portal.files.hint", { limit })}
                </span>
              </div>
            </fieldset>
            <fieldset className="flex flex-col gap-2">
              <legend className="mb-1 text-body-sm-medium text-primary">{t("client_portal.review.links")}</legend>
              {links.map((link) => (
                <div key={link.id} className="flex items-start gap-2">
                  <div className="grid min-w-0 flex-1 gap-2 sm:grid-cols-2">
                    <InputField
                      size="lg"
                      orientation="vertical"
                      type="url"
                      aria-label={t("client_portal.review.link_url")}
                      placeholder="https://"
                      value={link.url}
                      onChange={(e) => changeLink(link.id, { url: e.target.value })}
                      error={linkErrors[link.id] || undefined}
                    />
                    <InputField
                      size="lg"
                      orientation="vertical"
                      aria-label={t("client_portal.review.link_title")}
                      placeholder={t("client_portal.review.link_title")}
                      maxLength={255}
                      value={link.title}
                      onChange={(e) => changeLink(link.id, { title: e.target.value })}
                    />
                  </div>
                  <IconButton
                    variant="ghost"
                    size="md"
                    aria-label={t("client_portal.review.remove_link")}
                    icon={<Icon icon={DeleteOutline} />}
                    onClick={() => setLinks((current) => current.filter((row) => row.id !== link.id))}
                  />
                </div>
              ))}
              <div>
                <Button
                  variant="secondary"
                  size="md"
                  stretch="auto"
                  icon={<Icon icon={AddOutline} />}
                  label={t("client_portal.review.add_link")}
                  disabled={links.length >= MAX_FILES}
                  onClick={() => {
                    lastLinkId.current += 1;
                    const id = lastLinkId.current;
                    setLinks((current) => [...current, { id, url: "", title: "" }]);
                  }}
                />
              </div>
            </fieldset>
          </div>
        </DialogBody>
      </DialogMain>
      <DialogActions>
        <Button
          variant="secondary"
          size="md"
          stretch="auto"
          label={t("client_portal.common.cancel")}
          onClick={onClose}
        />
        <Button
          type="submit"
          variant="primary"
          size="md"
          stretch="auto"
          label={t("client_portal.review.send")}
          loading={isSubmitting}
          disabled={isEmpty || isUploading}
        />
      </DialogActions>
    </form>
  );
});

export function SendReviewModal(props: Props & { isOpen: boolean }) {
  const { isOpen, ...formProps } = props;

  return (
    <Dialog
      open={isOpen}
      disablePointerDismissal
      onOpenChange={(open) => {
        if (!open) formProps.onClose();
      }}
    >
      <DialogContent size="md">
        <SendReviewForm {...formProps} />
      </DialogContent>
    </Dialog>
  );
}
