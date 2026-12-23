/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useCallback } from "react";
// plane imports
import { setToast } from "@plane/blocks/toast";
import { useTranslation } from "@plane/i18n";
// components
import { getErrorMessage } from "@/components/client-portal/team/helper";
// services
import { TimeOffService } from "@/services/time-off.service";
// local imports
import { useReloadAll } from "./use-reload";

const timeOffService = new TimeOffService();

/** Adds a file to a request. When that fails, the request is still fine, and people can try again right there. */
export const useUploadFile = (workspaceSlug: string) => {
  const { t } = useTranslation();
  const reload = useReloadAll(workspaceSlug);

  return useCallback(
    /** True when the file is there. */
    async function upload(requestId: string, file: File, failedTitle: string): Promise<boolean> {
      try {
        await timeOffService.uploadFile(workspaceSlug, requestId, file);
        await reload();
        return true;
      } catch (error) {
        setToast({
          type: "error",
          title: failedTitle,
          message: getErrorMessage(error, t("client_portal.common.try_again")),
          actionItems: [
            { label: t("client_portal.common.retry"), onClick: () => void upload(requestId, file, failedTitle) },
          ],
        });
        return false;
      }
    },
    [reload, t, workspaceSlug]
  );
};
