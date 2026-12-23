/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useState } from "react";
// plane imports
import { Button } from "@makeplane/propel/components/button";
import { Icon } from "@makeplane/propel/components/icon";
import { DownloadOutline } from "@makeplane/propel/icons";
import { useTranslation } from "@plane/i18n";
import type { TTimeOffFilters } from "@plane/types";
// components
import { showErrorToast } from "@/components/client-portal/team/helper";
import { today } from "@/components/time-tracking/helper";
// helpers
import { downloadCsv } from "@/helpers/csv.helper";
import { loadRows } from "@/helpers/load-rows.helper";
// services
import { TimeOffService } from "@/services/time-off.service";
// local imports
import { useKindName } from "./helper";

const timeOffService = new TimeOffService();

type Props = {
  workspaceSlug: string;
  /** The ones that are on. */
  filters: TTimeOffFilters;
  /** How many requests that is. */
  total: number;
};

/** The requests of a list as a file for a spreadsheet. */
export function DownloadButton(props: Props) {
  const { workspaceSlug, filters, total } = props;
  // states
  const [isLoading, setIsLoading] = useState(false);
  // hooks
  const { t } = useTranslation();
  const getName = useKindName();

  const handleDownload = async () => {
    setIsLoading(true);
    try {
      const { results } = await loadRows(total, (limit, offset) =>
        timeOffService.requests(workspaceSlug, filters, limit, offset)
      );
      downloadCsv(
        `${workspaceSlug}-time-off-${today()}`,
        [
          { label: t("time_off.download.person"), value: ({ person }) => person.name },
          { label: t("time_off.form.kind"), value: ({ kind }) => getName(kind) },
          { label: t("time_off.download.first_day"), value: ({ first_day }) => first_day },
          { label: t("time_off.download.last_day"), value: ({ last_day }) => last_day ?? "" },
          {
            label: t("time_off.download.days"),
            value: ({ amount, kind }) => (kind.unit === "days" ? amount : ""),
          },
          { label: t("time.form.hours"), value: ({ amount, kind }) => (kind.unit === "hours" ? amount : "") },
          { label: t("time_off.download.state"), value: ({ state }) => t(`time_off.states.${state}`) },
          { label: t("time_off.form.note"), value: ({ note }) => note },
        ],
        results
      );
    } catch (error) {
      showErrorToast(t("time.report.download_failed"), error, t("client_portal.common.try_again"));
    } finally {
      setIsLoading(false);
    }
  };

  if (total === 0) return null;
  return (
    <Button
      variant="secondary"
      size="lg"
      stretch="auto"
      icon={<Icon icon={DownloadOutline} />}
      label={t("time.report.download")}
      loading={isLoading}
      onClick={() => void handleDownload()}
    />
  );
}
