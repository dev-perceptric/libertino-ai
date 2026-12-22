/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useId, useRef, useState } from "react";
// plane imports
import { Button } from "@makeplane/propel/components/button";
import { Icon } from "@makeplane/propel/components/icon";
import { IconButton } from "@makeplane/propel/components/icon-button";
import { AttachOutline, DeleteOutline } from "@makeplane/propel/icons";
import { setToast } from "@plane/blocks/toast";
import { useTranslation } from "@plane/i18n";
import type { TClientFile } from "@plane/types";
import { convertBytesToSize } from "@plane/utils";
// local imports
import { ClientFileRow } from "./file-row";

type TPickedFile = Pick<TClientFile, "id" | "name" | "size">;

type Props = {
  value: TPickedFile[];
  onChange: (update: (files: TPickedFile[]) => TPickedFile[]) => void;
  uploadFile: (file: File) => Promise<TPickedFile>;
  fileSizeLimit: number;
  onUploadingChange?: (isUploading: boolean) => void;
  disabled?: boolean;
  "aria-label"?: string;
};

const MAX_FILES = 10;

/** A list of files with a button to add more. Files upload as soon as they're picked. */
export function ClientFilePicker(props: Props) {
  const { value, onChange, uploadFile, fileSizeLimit, onUploadingChange, disabled, "aria-label": ariaLabel } = props;
  // refs
  const inputRef = useRef<HTMLInputElement>(null);
  // states
  const [isUploading, setIsUploading] = useState(false);
  // plane hooks
  const { t } = useTranslation();
  const hintId = useId();
  // derived values
  const limit = convertBytesToSize(fileSizeLimit);

  const showError = (message: string) =>
    setToast({ type: "error", title: t("client_portal.files.upload_failed"), message });

  const handleFiles = async (files: File[]) => {
    const room = MAX_FILES - value.length;
    if (files.length > room) showError(t("client_portal.files.too_many", { count: MAX_FILES }));
    setIsUploading(true);
    onUploadingChange?.(true);
    for (const file of files.slice(0, room)) {
      if (file.size > fileSizeLimit) {
        showError(t("client_portal.files.too_big", { name: file.name, limit }));
        continue;
      }
      try {
        // One at a time, so the list keeps the order the files were picked in
        // oxlint-disable-next-line no-await-in-loop
        const uploaded = await uploadFile(file);
        onChange((current) => [...current, uploaded]);
      } catch (error) {
        const message = (error as { error?: string } | undefined)?.error;
        showError(message ?? t("client_portal.common.try_again"));
      }
    }
    setIsUploading(false);
    onUploadingChange?.(false);
  };

  return (
    <div className="flex flex-col gap-2">
      {value.map((file) => (
        <ClientFileRow
          key={file.id}
          file={file}
          action={
            !disabled && (
              <IconButton
                variant="ghost"
                size="sm"
                aria-label={t("client_portal.files.remove", { name: file.name })}
                icon={<Icon icon={DeleteOutline} />}
                onClick={() => onChange((current) => current.filter((row) => row.id !== file.id))}
              />
            )
          }
        />
      ))}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <input
          ref={inputRef}
          type="file"
          multiple
          hidden
          onChange={(e) => {
            const files = Array.from(e.target.files ?? []);
            // Picking the same file twice should work
            e.target.value = "";
            if (files.length > 0) void handleFiles(files);
          }}
        />
        <Button
          variant="secondary"
          size="md"
          stretch="auto"
          icon={<Icon icon={AttachOutline} />}
          label={isUploading ? t("client_portal.files.uploading") : t("client_portal.files.add")}
          aria-label={ariaLabel ? `${t("client_portal.files.add")}: ${ariaLabel}` : undefined}
          aria-describedby={hintId}
          loading={isUploading}
          disabled={disabled || value.length >= MAX_FILES}
          onClick={() => inputRef.current?.click()}
        />
        <span id={hintId} className="text-caption-md-regular text-tertiary">
          {t("client_portal.files.hint", { limit })}
        </span>
      </div>
    </div>
  );
}
