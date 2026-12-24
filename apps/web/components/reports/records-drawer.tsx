/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useState } from "react";
// plane imports
import { DrawerBody, DrawerFooter } from "@makeplane/propel/components/drawer";
import { useTranslation } from "@plane/i18n";
import { EmptyStateCompact } from "@plane/blocks/empty-state";
import type {
  TReportAmountRecord,
  TReportKey,
  TReportQuestion,
  TReportRecord,
  TReportRecords,
  TReportSource,
} from "@plane/types";
// components
import { useRecordLines } from "@/components/answers/record-lines";
import { PortalListLoader, PortalLoadError } from "@/components/client-portal/portal/load-states";
// hooks
import { useReportRecords } from "@/hooks/use-reports";
// local imports
import { getColumn, isAmounts, NOTHING, useCellText, useFieldLabel, useNumberText } from "./helper";
import { RecordsList, RecordsPanel } from "./records-list";

const PAGE = 50;

/** The number someone clicked. No keys: the total. */
export type TPickedNumber = { keys: TReportKey[]; names: string[]; column: string };

type Props = {
  workspaceSlug: string;
  source: TReportSource;
  question: TReportQuestion;
  picked: TPickedNumber;
  onClose: () => void;
};

const isAmountRecord = (record: TReportRecord | TReportAmountRecord): record is TReportAmountRecord =>
  isAmounts(record.value);

/** The first line of a record is what it is, and the second one the rest of it. */
const getLines = ({ date, work_item, project, client, person }: TReportRecord, dateText: string) => {
  const name = work_item ?? project;
  const rest = [date && dateText, person, name === project ? null : project, client];
  return { name: name ?? NOTHING, rest: rest.filter(Boolean).join(" · ") };
};

function RecordList(props: Omit<Props, "onClose">) {
  const { workspaceSlug, source, question, picked } = props;
  // states
  const [limit, setLimit] = useState(PAGE);
  // hooks
  const { t } = useTranslation();
  const getCellText = useCellText();
  const getAmountLines = useRecordLines();
  const getNumberText = useNumberText();
  const getFieldLabel = useFieldLabel();
  const { data, error, mutate, isLoading } = useReportRecords(
    workspaceSlug,
    question,
    { keys: picked.keys, column: picked.column },
    limit
  );
  // derived values
  const kind = getColumn(source, picked.column)?.kind ?? "count";
  const hidden = data?.hidden;

  /** An hour, a work item, a project or a client, or what an amount is made of */
  const getRecord = (record: TReportRecord | TReportAmountRecord, records: TReportRecords) =>
    isAmountRecord(record)
      ? { ...getAmountLines(record), value: getCellText("money", record.value) }
      : { ...getLines(record, getCellText("date", record.date)), value: getValue(record, records) };

  /** One entry has hours. One work item counts as one, which only says something for a part of a share. */
  const getValue = ({ value }: TReportRecord, { kind: recordKind, parts }: TReportRecords) => {
    if (recordKind === "hours") return getNumberText("minutes", value);
    const [part] = Object.keys(parts ?? {});
    return part && value ? getFieldLabel(part) : "";
  };

  const getShareText = ({ column, value, parts }: TReportRecords) => {
    const [part, whole] = Object.entries(parts ?? {});
    if (!part || !whole) return undefined;
    const partKind = getColumn(source, part[0])?.kind ?? "count";
    return t(`reports.records.part_${column}`, {
      part: getNumberText(partKind, part[1]),
      whole: getNumberText(partKind, whole[1]),
      share: getCellText("share", value),
    });
  };

  const renderList = () => {
    if (!data)
      return error ? (
        error.error ? (
          <p className="text-body-sm-regular text-secondary">{error.error}</p>
        ) : (
          <PortalLoadError onRetry={() => void mutate()} />
        )
      ) : (
        <PortalListLoader />
      );
    if (data.results.length === 0)
      return hidden ? null : (
        <EmptyStateCompact assetKey="page" title={t("reports.records.empty")} rootClassName="py-10" />
      );
    return (
      <RecordsList
        records={data.results.map((record) => ({
          ...getRecord(record, data),
          id: record.id,
          url: record.url,
        }))}
        total={data.total}
        isLoading={isLoading}
        onShowMore={() => setLimit(limit + PAGE)}
      />
    );
  };

  return (
    <>
      <DrawerBody tabIndex={0}>
        <div className="flex flex-col gap-4">
          {renderList()}
          {hidden && (
            <p className="text-body-xs-regular text-tertiary">
              {t("answers.records.hidden_with", { count: hidden.count, sum: getCellText("money", hidden.amount) })}
            </p>
          )}
        </div>
      </DrawerBody>
      {data && (
        <DrawerFooter>
          <div className="flex w-full flex-col gap-0.5">
            <p className="flex items-baseline justify-between gap-4 text-body-md-semibold text-primary">
              <span>{getFieldLabel(picked.column)}</span>
              <span className="tabular-nums">{getCellText(kind, data.value)}</span>
            </p>
            {data.parts && <p className="text-body-xs-regular text-tertiary">{getShareText(data)}</p>}
          </div>
        </DrawerFooter>
      )}
    </>
  );
}

/** What's behind a number: the hours or work items that add up to it. */
export function RecordsDrawer(props: Omit<Props, "picked"> & { picked: TPickedNumber | undefined }) {
  const { picked, onClose, ...rest } = props;
  // hooks
  const { t } = useTranslation();
  const getFieldLabel = useFieldLabel();

  return (
    <RecordsPanel
      isOpen={Boolean(picked)}
      title={picked?.names.join(", ") || t("reports.values.total")}
      about={picked ? getFieldLabel(picked.column) : ""}
      onClose={onClose}
    >
      {picked && <RecordList key={JSON.stringify(picked)} picked={picked} {...rest} />}
    </RecordsPanel>
  );
}
