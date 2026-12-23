/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useState } from "react";
// plane imports
import { ConfirmDialog } from "@plane/blocks/dialog";
import { setToast } from "@plane/blocks/toast";
import { useTranslation } from "@plane/i18n";
import type { TReport, TReportDefinition } from "@plane/types";
// components
import { showTimeError } from "@/components/time-tracking/helper";
// hooks
import { useProject } from "@/hooks/store/use-project";
import { useReloadReports } from "@/hooks/use-reports";
// services
import { ReportsService } from "@/services/reports.service";

const reportsService = new ReportsService();

const MAX_NAME = 100;

/** A copy of your own, private until you share it. With changes that weren't saved, when there are any. */
export const useCopyReport = (workspaceSlug: string) => {
  const { t } = useTranslation();
  const { joinedProjectIds } = useProject();
  const reloadReports = useReloadReports();

  return async (report: TReport, definition: TReportDefinition = report.definition): Promise<TReport | undefined> => {
    try {
      const copy = await reportsService.create(workspaceSlug, {
        name: t("reports.list.copy_name", { name: report.name }).slice(0, MAX_NAME),
        text: report.text,
        definition,
        // Someone can read a report of a project they aren't on, but can't put one there
        project_id: joinedProjectIds.find((id) => id === report.project_id) ?? null,
        sharing: "private",
        people: [],
        copy_of: report.id,
      });
      void reloadReports();
      setToast({
        type: "success",
        title: t("reports.list.copied"),
        message: t("reports.list.copied_description"),
      });
      return copy;
    } catch (error) {
      showTimeError(t("reports.list.copy_failed"), error, t("client_portal.common.try_again"));
      return undefined;
    }
  };
};

type Props = {
  workspaceSlug: string;
  report: Pick<TReport, "id" | "name">;
  isOpen: boolean;
  onClose: () => void;
  onDeleted?: () => void;
};

export function DeleteReportDialog(props: Props) {
  const { workspaceSlug, report, isOpen, onClose, onDeleted } = props;
  // states
  const [isDeleting, setIsDeleting] = useState(false);
  // hooks
  const { t } = useTranslation();
  const reloadReports = useReloadReports();

  const handleDelete = async () => {
    setIsDeleting(true);
    try {
      await reportsService.remove(workspaceSlug, report.id);
      void reloadReports();
      setToast({ type: "success", title: t("reports.delete.done", { name: report.name }) });
      onClose();
      onDeleted?.();
    } catch (error) {
      showTimeError(t("reports.delete.failed"), error, t("client_portal.common.try_again"));
    } finally {
      setIsDeleting(false);
    }
  };

  return (
    <ConfirmDialog
      isOpen={isOpen}
      title={t("reports.delete.title", { name: report.name })}
      content={t("reports.delete.description")}
      primaryButtonText={{ loading: t("reports.delete.action"), default: t("reports.delete.action") }}
      secondaryButtonText={t("time.form.cancel")}
      isSubmitting={isDeleting}
      handleClose={onClose}
      handleSubmit={handleDelete}
    />
  );
}
