/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useRef, useState } from "react";
import { observer } from "mobx-react";
// plane imports
import { Button } from "@makeplane/propel/components/button";
import { Checkbox } from "@makeplane/propel/components/checkbox";
import { Icon } from "@makeplane/propel/components/icon";
import { IconButton } from "@makeplane/propel/components/icon-button";
import { InputField } from "@makeplane/propel/components/input-field";
import { AddOutline, AttachOutline, DeleteOutline } from "@makeplane/propel/icons";
import { setToast } from "@plane/blocks/toast";
import type { TWizardStep } from "@plane/blocks/wizard";
import { useWizardRun, Wizard, WizardTextArea } from "@plane/blocks/wizard";
import { useTranslation } from "@plane/i18n";
import type { TWorkItemClient } from "@plane/types";
import { convertBytesToSize } from "@plane/utils";
// hooks
import { useInstance } from "@/hooks/store/use-instance";
import { useIssueDetail } from "@/hooks/store/use-issue-detail";
// services
import { ClientsService } from "@/services/client-portal";
// local imports
import { getErrorMessage, showErrorToast } from "./helper";

const clientsService = new ClientsService();

const MAX_FILES = 10;
const DEFAULT_FILE_SIZE_LIMIT = 10 * 1024 * 1024;

type Props = {
  workspaceSlug: string;
  projectId: string;
  issueId: string;
  companyName: string;
  /** Someone there joined and can answer it. */
  hasApprover: boolean;
  version: number;
  isOpen: boolean;
  onClose: () => void;
  onSent: (data: TWorkItemClient) => void;
};

type TDraftLink = { id: number; url: string; title: string };

const SendReviewSteps = observer(function SendReviewSteps(props: Props & { onRestart: () => void }) {
  const { workspaceSlug, projectId, issueId, companyName, hasApprover, version, isOpen, onClose, onSent, onRestart } =
    props;
  // refs
  const inputRef = useRef<HTMLInputElement>(null);
  const lastLinkId = useRef(0);
  // states
  const [note, setNote] = useState("");
  const [fileIds, setFileIds] = useState<string[]>([]);
  const [links, setLinks] = useState<TDraftLink[]>([{ id: 0, url: "", title: "" }]);
  // The section behind counts the next version as soon as this one is sent
  const [sentVersion, setSentVersion] = useState<number | undefined>();
  const [isUploading, setIsUploading] = useState(false);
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
  const filledLinks = links
    .filter((link) => link.url.trim())
    .map(({ id, url, title }) => ({
      id,
      title: title.trim(),
      url: /^https?:\/\//i.test(url.trim()) ? url.trim() : `https://${url.trim()}`,
    }));
  const isEmpty = !note.trim() && fileIds.length === 0 && filledLinks.length === 0;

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
  };

  const validateLinks = () => {
    if (filledLinks.some(({ url }) => !URL.canParse(url) || !new URL(url).hostname.includes(".")))
      return t("client_portal.review.link_invalid");
    return isEmpty ? t("client_portal.review.empty") : undefined;
  };

  const steps: TWizardStep[] = [
    {
      id: "note",
      title: t("client_portal.review.note_question", { company: companyName }),
      description: t("client_portal.review.send_description"),
      canSkip: !note.trim(),
      shortcut: "mod-enter",
      content: <WizardTextArea maxLength={10000} value={note} onChange={setNote} />,
    },
    {
      id: "files",
      title: t("client_portal.review.files_question"),
      canSkip: fileIds.length === 0,
      isBusy: isUploading,
      content: (
        <div className="flex flex-col gap-3">
          {attachmentIds.map((id) => {
            const attachment = getAttachmentById(id);
            if (!attachment) return null;
            const isPicked = fileIds.includes(id);
            return (
              <label key={id} className="flex cursor-pointer items-center gap-2 text-body-xs-regular text-secondary">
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
            <span className="text-caption-md-regular text-tertiary">{t("client_portal.files.hint", { limit })}</span>
          </div>
        </div>
      ),
    },
    {
      id: "links",
      title: t("client_portal.review.links_question"),
      description: t("client_portal.review.links_question_description"),
      validate: validateLinks,
      content: (
        <div className="flex flex-col gap-3">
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
        </div>
      ),
    },
  ];

  const handleSubmit = async () => {
    try {
      const data = await clientsService.sendForReview(workspaceSlug, projectId, issueId, {
        note: note.trim(),
        file_ids: fileIds,
        links: filledLinks.map(({ title, url }) => ({ title: title || url, url })),
      });
      setSentVersion(version);
      onSent(data);
      return undefined;
    } catch (error) {
      return { message: getErrorMessage(error, t("client_portal.common.try_again")) };
    }
  };

  return (
    <Wizard
      isOpen={isOpen}
      title={t("client_portal.review.send_title", { version: sentVersion ?? version, company: companyName })}
      steps={steps}
      submitLabel={t("client_portal.review.send")}
      onSubmit={handleSubmit}
      onClose={onClose}
      onClosed={onRestart}
      hasChanges={!isEmpty}
      done={{
        title: t("client_portal.review.sent_toast", { version: sentVersion ?? version }),
        description: hasApprover
          ? t("client_portal.review.sent_toast_message", { company: companyName })
          : t("documents.review.no_approver", { company: companyName }),
        primaryAction: { label: t("wizard.done"), onClick: onClose },
      }}
    />
  );
});

/** Sends a version to the client, one question at a time. */
export function SendReviewWizard(props: Props) {
  const { run, restart } = useWizardRun();

  return <SendReviewSteps key={run} {...props} onRestart={restart} />;
}
