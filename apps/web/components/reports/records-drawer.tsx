/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useState } from "react";
import Link from "next/link";
// plane imports
import { Button } from "@makeplane/propel/components/button";
import {
  Drawer,
  DrawerBody,
  DrawerClose,
  DrawerFooter,
  DrawerHeader,
  DrawerHeaderActions,
  DrawerHeaderContent,
  DrawerPanel,
  DrawerTitle,
} from "@makeplane/propel/components/drawer";
import { Icon } from "@makeplane/propel/components/icon";
import { IconButton } from "@makeplane/propel/components/icon-button";
import { CloseOutline } from "@makeplane/propel/icons";
import { useTranslation } from "@plane/i18n";
import type { TReportKey, TReportQuestion, TReportRecord, TReportRecords, TReportSource } from "@plane/types";
// components
import { PortalListLoader, PortalLoadError } from "@/components/client-portal/portal/load-states";
// hooks
import { useReportRecords } from "@/hooks/use-reports";
// local imports
import { getColumn, NOTHING, useCellText, useFieldLabel, useNumberText } from "./helper";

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
      share: getNumberText("share", value),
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
      return <p className="text-body-sm-regular text-tertiary">{t("reports.records.empty")}</p>;
    return (
      <div className="flex flex-col gap-4">
        <p className="text-body-xs-regular text-tertiary">{t("reports.records.count", { count: data.total })}</p>
        <ul className="flex flex-col divide-y divide-subtle border-y border-subtle">
          {data.results.map((record) => {
            const { name, rest } = getLines(record, getCellText("date", record.date));
            return (
              <li key={record.id} className="flex items-start justify-between gap-4 py-2.5">
                <span className="flex min-w-0 flex-col gap-0.5">
                  {record.url ? (
                    <Link
                      href={record.url}
                      className="rounded-xs text-body-sm-medium break-words text-primary outline-none hover:underline focus-visible:ring-2 focus-visible:ring-accent-strong"
                    >
                      {name}
                    </Link>
                  ) : (
                    <span className="text-body-sm-medium break-words text-primary">{name}</span>
                  )}
                  <span className="text-body-xs-regular break-words text-tertiary">{rest}</span>
                </span>
                <span className="shrink-0 text-body-sm-regular text-secondary tabular-nums">
                  {getValue(record, data)}
                </span>
              </li>
            );
          })}
        </ul>
        {data.results.length < data.total && (
          <span className="self-center">
            <Button
              variant="secondary"
              size="md"
              stretch="auto"
              label={t("reports.result.show_more")}
              loading={isLoading}
              onClick={() => setLimit(limit + PAGE)}
            />
          </span>
        )}
      </div>
    );
  };

  return (
    <>
      <DrawerBody tabIndex={0}>{renderList()}</DrawerBody>
      {data && (
        <DrawerFooter>
          <div className="flex w-full flex-col gap-0.5">
            <p className="flex items-baseline justify-between gap-4 text-body-md-semibold text-primary">
              <span>{getFieldLabel(picked.column)}</span>
              <span className="tabular-nums">{getNumberText(kind, data.value)}</span>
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
    <Drawer
      open={Boolean(picked)}
      swipeDirection="right"
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DrawerPanel variant="overlay" side="end" size="md" backdrop>
        {picked && (
          <>
            <DrawerHeader>
              <DrawerHeaderContent>
                <DrawerTitle>{picked.names.join(", ") || t("reports.values.total")}</DrawerTitle>
                <p className="text-body-xs-regular text-tertiary">{getFieldLabel(picked.column)}</p>
              </DrawerHeaderContent>
              <DrawerHeaderActions side="end">
                <DrawerClose
                  render={
                    <IconButton
                      variant="ghost"
                      size="md"
                      aria-label={t("close")}
                      icon={<Icon icon={CloseOutline} />}
                    />
                  }
                />
              </DrawerHeaderActions>
            </DrawerHeader>
            <RecordList key={JSON.stringify(picked)} picked={picked} {...rest} />
          </>
        )}
      </DrawerPanel>
    </Drawer>
  );
}
