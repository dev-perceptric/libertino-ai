/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { Banner } from "@makeplane/propel/components/banner";
import { Button } from "@makeplane/propel/components/button";
import { useTranslation } from "@plane/i18n";
import type { TReportList } from "@plane/types";

type TStoppedReport = NonNullable<TReportList["stopped"]>[number];

/** Reports that aren't emailed anymore since the person behind them left. Admins can take over. */
export function StoppedBanners(props: { stopped: TStoppedReport[]; onTakeOver: (report: TStoppedReport) => void }) {
  const { stopped, onTakeOver } = props;
  const { t } = useTranslation();

  return stopped.map((report) => (
    <Banner
      key={report.report_id}
      variant="warning"
      placement="inline"
      title={t("reports.stopped.one", { name: report.name, person: report.owner_name })}
      description={t("reports.stopped.description")}
      actions={
        <Button
          variant="secondary"
          size="md"
          stretch="auto"
          label={t("reports.stopped.take_over")}
          onClick={() => onTakeOver(report)}
        />
      }
    />
  ));
}
