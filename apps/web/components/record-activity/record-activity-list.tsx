/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useState } from "react";
// plane imports
import { Button } from "@makeplane/propel/components/button";
import { useTranslation } from "@plane/i18n";
import type { TActivityValue, TRecordActivity } from "@plane/types";
import { Loader } from "@plane/blocks/skeleton";
// hooks
import { useRecordActivity } from "@/hooks/use-record-activity";
// local imports
import { ActivityRow } from "./activity-row";
import { groupByEvent } from "./helper";

type Props = {
  workspaceSlug: string;
  /** Such as "client", from the record types of the server. */
  recordType: string;
  recordId: string;
  /** The name of a field in the reader's language. The change is for records that say more, such as which line it was. */
  fieldLabel: (field: string, change: TRecordActivity) => string;
  /** For values that need a unit, such as minutes or money. Return nothing for the rest. */
  formatValue?: (field: string, value: TActivityValue) => string | undefined;
  /** The whole sentence, for a change that reads better without the values from before and after. */
  describe?: (name: string, change: TRecordActivity) => string | undefined;
  /** Leaves out rows of one change that say nothing here. At least one has to stay. */
  tidyEvent?: (event: TRecordActivity[]) => TRecordActivity[];
  /** How many changed fields to start with. */
  limit?: number;
};

/** Who changed what on a record, newest first. Works for every record with a history. */
export function RecordActivityList(props: Props) {
  const { workspaceSlug, recordType, recordId, fieldLabel, formatValue, describe, tidyEvent, limit = 20 } = props;
  // states
  const [pages, setPages] = useState(1);
  // hooks
  const { data, error, isValidating, mutate } = useRecordActivity(workspaceSlug, recordType, recordId, limit * pages);
  const { t } = useTranslation();

  if (!data && error)
    return (
      <div className="flex flex-wrap items-center gap-3">
        <p className="text-body-xs-regular text-secondary">{t("record_activity.failed")}</p>
        <Button
          variant="secondary"
          size="md"
          stretch="auto"
          label={t("client_portal.common.retry")}
          loading={isValidating}
          onClick={() => void mutate()}
        />
      </div>
    );
  if (!data)
    return (
      <Loader className="flex flex-col gap-3">
        <Loader.Item height="24px" width="70%" />
        <Loader.Item height="24px" width="50%" />
        <Loader.Item height="24px" width="60%" />
      </Loader>
    );
  if (data.results.length === 0)
    return <p className="text-body-xs-regular text-tertiary">{t("record_activity.empty")}</p>;

  return (
    <div className="flex flex-col items-start gap-2">
      <ul className="flex w-full flex-col divide-y divide-subtle">
        {groupByEvent(data.results).map((event) => (
          <ActivityRow
            key={event[0]?.event_id}
            event={tidyEvent?.(event) ?? event}
            fieldLabel={fieldLabel}
            formatValue={formatValue}
            describe={describe}
          />
        ))}
      </ul>
      {data.total > data.results.length && (
        <Button
          variant="secondary"
          size="md"
          stretch="auto"
          label={t("time.report.show_more")}
          loading={isValidating}
          onClick={() => setPages(pages + 1)}
        />
      )}
    </div>
  );
}
