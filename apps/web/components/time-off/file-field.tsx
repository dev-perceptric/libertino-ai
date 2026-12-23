/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useId, useRef } from "react";
// plane imports
import { Button } from "@makeplane/propel/components/button";
import { Icon } from "@makeplane/propel/components/icon";
import { IconButton } from "@makeplane/propel/components/icon-button";
import { AttachOutline, DeleteOutline } from "@makeplane/propel/icons";
import { setToast } from "@plane/blocks/toast";
import { useTranslation } from "@plane/i18n";
import { convertBytesToSize } from "@plane/utils";
// components
import { ClientFileRow } from "@/components/client-portal/common/file-row";
// local imports
import { useFileLimit } from "./use-file-limit";

type Props = {
  /** One that's picked and still has to upload, or one that's there already. */
  file: { name: string; size: number } | null;
  label: string;
  href?: string;
  isBusy?: boolean;
  /** Without it, the file is only there to read. */
  onPick?: (file: File) => void;
  onRemove?: () => void;
};

/** One file, such as a doctor's note. Another one takes its place. */
export function FileField(props: Props) {
  const { file, label, href, isBusy, onPick, onRemove } = props;
  // refs
  const inputRef = useRef<HTMLInputElement>(null);
  // hooks
  const limit = useFileLimit();
  const hintId = useId();
  const { t } = useTranslation();
  // derived values
  const limitText = convertBytesToSize(limit);

  const handlePick = (picked: File | undefined) => {
    if (!picked || !onPick) return;
    if (picked.size > limit) {
      setToast({
        type: "error",
        title: t("client_portal.files.upload_failed"),
        message: t("time_off.file.hint", { limit: limitText }),
      });
      return;
    }
    onPick(picked);
  };

  return (
    <div className="flex flex-col gap-2">
      {file && (
        <ClientFileRow
          file={file}
          href={href}
          action={
            onRemove && (
              <IconButton
                variant="ghost"
                size="sm"
                aria-label={t("client_portal.files.remove", { name: file.name })}
                icon={<Icon icon={DeleteOutline} />}
                disabled={isBusy}
                onClick={onRemove}
              />
            )
          }
        />
      )}
      {onPick && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <input
            ref={inputRef}
            type="file"
            hidden
            onChange={(e) => {
              handlePick(e.target.files?.[0]);
              // Picking the same file twice should work
              e.target.value = "";
            }}
          />
          <Button
            variant="secondary"
            size="md"
            stretch="auto"
            icon={<Icon icon={AttachOutline} />}
            label={file ? t("time_off.file.replace") : label}
            aria-describedby={hintId}
            loading={isBusy}
            onClick={() => inputRef.current?.click()}
          />
          <span id={hintId} className="text-caption-md-regular text-tertiary">
            {t("time_off.file.hint", { limit: limitText })}
          </span>
        </div>
      )}
    </div>
  );
}
