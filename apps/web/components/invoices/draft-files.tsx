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
import { AttachOutline, CloseOutline } from "@makeplane/propel/icons";
import { setToast } from "@plane/blocks/toast";
import { useTranslation } from "@plane/i18n";
import type { TInvoice } from "@plane/types";
import { convertBytesToSize } from "@plane/utils";
// hooks
import { invoiceService } from "@/hooks/use-invoices";
import { useFileSize } from "@/hooks/use-file-size";
// local imports
import type { TDraft } from "./use-draft";
import { getError } from "./use-draft";

const MOST_FILES = 5;

/** Files the client can open with the invoice, such as a signed quote. */
export function DraftFiles({ draft }: { draft: TDraft }) {
  const { workspaceSlug, invoice, save } = draft;
  // states
  const [busy, setBusy] = useState<string | undefined>();
  // refs
  const inputRef = useRef<HTMLInputElement>(null);
  // hooks
  const { maxFileSize } = useFileSize();
  const { t } = useTranslation();

  const run = async (name: string, change: () => Promise<TInvoice>) => {
    setBusy(name);
    const message = getError(await save(change));
    setBusy(undefined);
    if (message) setToast({ type: "error", title: t("invoices.side.file_failed"), message });
  };

  const handlePick = (file: File | undefined) => {
    // The same file can be picked again
    if (inputRef.current) inputRef.current.value = "";
    if (!file) return;
    if (file.size > maxFileSize) {
      setToast({
        type: "error",
        title: t("invoices.side.file_failed"),
        message: t("invoices.side.file_too_big", { size: convertBytesToSize(maxFileSize) }),
      });
      return;
    }
    void run("new", () => invoiceService.addFile(workspaceSlug, invoice.id, file));
  };

  return (
    <div className="flex flex-col items-start gap-2">
      <h3 className="text-body-sm-medium text-primary">{t("invoices.side.files")}</h3>
      <p className="text-body-xs-regular text-tertiary">{t("invoices.side.files_hint")}</p>
      {invoice.files.length > 0 && (
        <ul className="flex w-full flex-col gap-1">
          {invoice.files.map(({ id, name }) => (
            <li key={id} className="flex items-center gap-2 text-body-xs-regular text-secondary">
              <AttachOutline className="size-4 shrink-0 text-tertiary" />
              <span className="min-w-0 flex-1 truncate" title={name}>
                {name}
              </span>
              <IconButton
                variant="ghost"
                size="sm"
                aria-label={t("invoices.side.remove_file", { name })}
                loading={busy === id}
                icon={<Icon icon={CloseOutline} />}
                onClick={() => void run(id, () => invoiceService.removeFile(workspaceSlug, invoice.id, id))}
              />
            </li>
          ))}
        </ul>
      )}
      {invoice.files.length < MOST_FILES && (
        <>
          <Button
            variant="secondary"
            size="md"
            stretch="auto"
            icon={<Icon icon={AttachOutline} />}
            label={t(busy === "new" ? "invoices.side.adding_file" : "invoices.side.add_file")}
            loading={busy === "new"}
            onClick={() => inputRef.current?.click()}
          />
          <input
            ref={inputRef}
            type="file"
            className="hidden"
            tabIndex={-1}
            aria-label={t("invoices.side.add_file")}
            onChange={(e) => handlePick(e.target.files?.[0])}
          />
        </>
      )}
    </div>
  );
}
