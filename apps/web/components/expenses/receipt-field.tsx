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
import { LinearProgress } from "@makeplane/propel/components/linear-progress";
import { CameraOutline, DeleteOutline, ReceiptOutline } from "@makeplane/propel/icons";
import { useTranslation } from "@plane/i18n";
import { convertBytesToSize } from "@plane/utils";
// components
import { useFileLimit } from "@/components/time-off/use-file-limit";

/** An iPhone sends its photos as one of these when the list names them. */
const TYPES = ["image/jpeg", "image/png", "image/webp", "application/pdf"];

const LINK =
  "min-w-0 flex-1 truncate rounded-sm text-body-xs-medium text-secondary outline-none hover:underline focus-visible:outline-2 focus-visible:outline-accent-strong focus-visible:outline-solid";

type Props = {
  /** One that was picked and goes up after saving. */
  file: File | null;
  /** Opens the one that's there already. */
  savedUrl?: string;
  /** From 0 to 100, while it goes up. */
  progress?: number;
  /** Without these, the receipt is only there to look at. */
  onPick?: (file: File) => void;
  onRemove?: () => void;
};

/** A photo or a PDF of the receipt. On a phone the button also offers the camera. */
export function ReceiptField(props: Props) {
  const { file, savedUrl, progress, onPick, onRemove } = props;
  const [error, setError] = useState<string | undefined>();
  // refs
  const inputRef = useRef<HTMLInputElement>(null);
  // hooks
  const limitBytes = useFileLimit();
  const hintId = useId();
  const { t } = useTranslation();
  // derived values
  const hasOne = Boolean(file ?? savedUrl);
  const limit = convertBytesToSize(limitBytes);

  const handlePick = (picked: File | undefined) => {
    if (!picked) return;
    if (!TYPES.includes(picked.type)) setError(t("expenses.receipt.wrong_type"));
    else if (picked.size > limitBytes) setError(t("expenses.receipt.too_big", { limit }));
    else {
      setError(undefined);
      onPick?.(picked);
    }
  };

  if (!hasOne && !onPick) return null;

  return (
    <fieldset className="flex min-w-0 flex-col gap-2">
      <legend className="mb-1.5 text-body-sm-medium text-primary">{t("expenses.receipt.label")}</legend>
      {hasOne && (
        <div className="flex min-h-10 items-center gap-2 rounded-md border border-subtle bg-layer-2 py-1 pr-2 pl-3">
          <ReceiptOutline aria-hidden="true" className="size-4 shrink-0 text-tertiary" />
          {file ? (
            <span className="min-w-0 flex-1 truncate text-body-xs-medium text-secondary">{file.name}</span>
          ) : (
            <a href={savedUrl} target="_blank" rel="noopener noreferrer" className={LINK}>
              {t("expenses.receipt.open")}
            </a>
          )}
          {onRemove && progress === undefined && (
            <IconButton
              variant="ghost"
              size="md"
              aria-label={t("expenses.receipt.remove")}
              icon={<Icon icon={DeleteOutline} />}
              onClick={() => {
                setError(undefined);
                onRemove();
              }}
            />
          )}
        </div>
      )}
      {progress !== undefined && (
        <LinearProgress
          value={progress}
          size="sm"
          variant="brand"
          showValue={false}
          aria-label={t("expenses.receipt.uploading")}
        />
      )}
      {onPick && progress === undefined && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <input
            ref={inputRef}
            type="file"
            accept={TYPES.join(",")}
            hidden
            onChange={(e) => {
              handlePick(e.target.files?.[0]);
              // Picking the same file twice should work
              e.target.value = "";
            }}
          />
          <Button
            variant="secondary"
            size="lg"
            stretch="auto"
            icon={<Icon icon={CameraOutline} />}
            label={t(hasOne ? "expenses.receipt.replace" : "expenses.receipt.add")}
            aria-describedby={hintId}
            onClick={() => inputRef.current?.click()}
          />
          {error ? (
            <span id={hintId} role="alert" className="text-caption-md-regular text-danger-primary">
              {error}
            </span>
          ) : (
            <span id={hintId} className="text-caption-md-regular text-tertiary">
              {t("expenses.receipt.hint", { limit })}
            </span>
          )}
        </div>
      )}
    </fieldset>
  );
}
