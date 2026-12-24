/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useState } from "react";
// plane imports
import { Button } from "@makeplane/propel/components/button";
import { Icon } from "@makeplane/propel/components/icon";
import { Menu, MenuContent, MenuItem, MenuTrigger } from "@makeplane/propel/components/menu";
import { DownloadOutline } from "@makeplane/propel/icons";
import { setToast } from "@plane/blocks/toast";
import { useTranslation } from "@plane/i18n";
import type { TReportDefinition, TReportFormat } from "@plane/types";
// components
import { showTimeError } from "@/components/time-tracking/helper";
// hooks
import { useReportReader } from "@/hooks/use-reports";
// helpers
import { saveFile } from "@/helpers/save-file.helper";
// services
import type { TReportError } from "@/services/reports.service";
import { ReportsService } from "@/services/reports.service";
// local imports
import { useFileWords } from "./helper";

const reportsService = new ReportsService();

export const FORMATS: TReportFormat[] = ["pdf", "xlsx", "csv"];

type Props = {
  workspaceSlug: string;
  reportId?: string;
  name: string;
  /** As it's on the screen, saved or not */
  definition: TReportDefinition;
};

/** Makes a file with every row of a report, in the reader's language. */
export const useDownloadReport = (props: Props) => {
  const { workspaceSlug, reportId, name, definition } = props;
  // states
  const [isDownloading, setIsDownloading] = useState(false);
  // hooks
  const { t } = useTranslation();
  const reader = useReportReader();
  const words = useFileWords();

  const download = async (format: TReportFormat) => {
    setIsDownloading(true);
    try {
      const answer = await reportsService.export(
        workspaceSlug,
        { ...reader, format, name, definition, labels: words },
        reportId
      );
      // Not every character can be in the name of a file
      if ("file" in answer) saveFile(answer.file, `${name.replaceAll("/", "-").replaceAll("\\", "-")}.${format}`);
      else
        setToast({
          type: "info",
          title: t("reports.download.later"),
          message: t("reports.download.later_description", { email: answer.email }),
        });
    } catch (error) {
      // A PDF has room for fewer rows, and its server can be busy
      if (format === "pdf" && (error as TReportError | undefined)?.field === "format")
        setToast({
          type: "error",
          title: t("reports.download.failed"),
          message: (error as TReportError).error,
          actionItems: [
            {
              label: t("reports.download.as", { format: t("reports.download.xlsx") }),
              onClick: () => void download("xlsx"),
            },
          ],
        });
      else showTimeError(t("reports.download.failed"), error, t("client_portal.common.try_again"));
    } finally {
      setIsDownloading(false);
    }
  };

  return { download, isDownloading };
};

export function DownloadMenu(props: Props) {
  const { t } = useTranslation();
  const { download, isDownloading } = useDownloadReport(props);

  return (
    <Menu>
      <MenuTrigger
        render={
          <Button
            variant="secondary"
            size="md"
            stretch="auto"
            icon={<Icon icon={DownloadOutline} />}
            label={t("reports.download.action")}
            loading={isDownloading}
          />
        }
      />
      <MenuContent side="bottom" align="end">
        {FORMATS.map((format) => (
          <MenuItem key={format} label={t(`reports.download.${format}`)} onClick={() => void download(format)} />
        ))}
      </MenuContent>
    </Menu>
  );
}
