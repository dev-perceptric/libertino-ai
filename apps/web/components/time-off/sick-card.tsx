/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useState } from "react";
// plane imports
import { Button } from "@makeplane/propel/components/button";
import { useTranslation } from "@plane/i18n";
// hooks
import { useSick } from "@/hooks/use-time-off";
// services
import { TimeOffService } from "@/services/time-off.service";
// local imports
import { FileField } from "./file-field";
import { SickEndDialog } from "./sick-end-dialog";
import { useSickText } from "./use-sick-text";
import { useUploadFile } from "./use-upload-file";

const timeOffService = new TimeOffService();

/** While someone is off sick: since when, the doctor's note and the way back. */
export function SickCard({ workspaceSlug }: { workspaceSlug: string }) {
  // states
  const [isEnding, setIsEnding] = useState(false);
  const [isUploading, setIsUploading] = useState(false);
  // hooks
  const { data: request } = useSick(workspaceSlug);
  const uploadFile = useUploadFile(workspaceSlug);
  const getText = useSickText();
  const { t } = useTranslation();
  if (!request) return null;

  const handlePick = async (file: File) => {
    setIsUploading(true);
    await uploadFile(request.id, file, t("client_portal.files.upload_failed"));
    setIsUploading(false);
  };

  return (
    <section className="flex flex-col gap-4 rounded-lg border border-subtle bg-layer-1 p-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <h2 className="min-w-0 text-body-sm-semibold break-words text-primary">{getText(request)}</h2>
        <Button
          variant="primary"
          size="lg"
          stretch="auto"
          label={t(request.last_day ? "time_off.sick.change" : "time_off.sick.back")}
          onClick={() => setIsEnding(true)}
        />
      </div>
      <FileField
        file={request.file}
        href={request.file ? timeOffService.getFileUrl(workspaceSlug, request.id) : undefined}
        label={t("time_off.sick.add_note")}
        isBusy={isUploading}
        onPick={(file) => void handlePick(file)}
      />
      <SickEndDialog
        workspaceSlug={workspaceSlug}
        request={request}
        isOpen={isEnding}
        onClose={() => setIsEnding(false)}
      />
    </section>
  );
}
