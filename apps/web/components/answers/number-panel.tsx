/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

// plane imports
import { DrawerBody, DrawerFooter } from "@makeplane/propel/components/drawer";
import { useTranslation } from "@plane/i18n";
import type { TAmount, TAnswerRecord, TAnswerRecords } from "@plane/types";
// components
import { PortalListLoader, PortalLoadError } from "@/components/client-portal/portal/load-states";
import { useMoney } from "@/components/budgets/helper";
import { NOTHING, useDayText, useNumberText } from "@/components/reports/helper";
import { RecordsList, RecordsPanel } from "@/components/reports/records-list";
import { useDuration } from "@/components/time-tracking/helper";
// hooks
import type { TLoadRecords } from "@/hooks/use-answers";
import { useNumberRecords } from "@/hooks/use-answers";
// local imports
import { isAmount } from "./helper";

/** A number someone clicked, and how to get what it's made of. */
export type TOpenNumber = {
  /** Says which number it is, together with the question */
  id: string;
  title: string;
  /** What's counted, such as "Hours" */
  about: string;
  load: TLoadRecords;
};

/** The first line of a record is what it is, and the second one the rest of it. */
const useLines = () => {
  const { t } = useTranslation();
  const getDayText = useDayText();
  return (record: TAnswerRecord): { name: string; rest: string } => {
    const { name, work_item: item, line, budget, project, client, person, source } = record;
    const main = [name, item, line, budget, project, client].find(Boolean) ?? NOTHING;
    const day = record.date ?? record.due ?? record.last;
    const parts = [
      day && getDayText(day),
      source && source !== "time" && t(`answers.records.source.${source}`),
      person,
      line,
      budget,
      project,
      client,
    ];
    return { name: main, rest: [...new Set(parts)].filter((part) => part && part !== main).join(" · ") };
  };
};

const useValueText = () => {
  const formatMoney = useMoney();
  const formatDuration = useDuration();
  const getNumberText = useNumberText();
  return (kind: TAnswerRecords["kind"], value: number | TAmount): string => {
    if (isAmount(value)) return formatMoney(value.amount, value.currency);
    return kind === "deals" ? getNumberText("count", value) : formatDuration(value);
  };
};

function NumberRecords({ id, about, load }: TOpenNumber) {
  // hooks
  const { t } = useTranslation();
  const getLines = useLines();
  const getValueText = useValueText();
  const formatMoney = useMoney();
  const formatDuration = useDuration();
  const { records, error, isLoadingMore, loadMore, reload } = useNumberRecords(id, load);

  const renderList = () => {
    if (!records) {
      if (!error) return <PortalListLoader />;
      return error.error ? (
        <p role="alert" className="text-body-sm-regular text-secondary">
          {error.error}
        </p>
      ) : (
        <PortalLoadError onRetry={reload} />
      );
    }
    if (!records.results.length)
      return records.hidden ? null : <p className="text-body-sm-regular text-tertiary">{t("answers.records.empty")}</p>;
    return (
      <RecordsList
        records={records.results.map((record) => ({
          ...getLines(record),
          id: record.id,
          url: record.url,
          // A deal counts as one, which says nothing
          value: records.kind === "deals" && !isAmount(record.value) ? "" : getValueText(records.kind, record.value),
        }))}
        total={records.total}
        isLoading={isLoadingMore}
        onShowMore={loadMore}
      />
    );
  };

  const getHiddenText = ({ count, minutes, amount }: NonNullable<TAnswerRecords["hidden"]>) => {
    const sum = amount ? formatMoney(amount.amount, amount.currency) : minutes && formatDuration(minutes);
    return sum ? t("answers.records.hidden_with", { count, sum }) : t("answers.records.hidden", { count });
  };

  return (
    <>
      <DrawerBody tabIndex={0}>
        <div className="flex flex-col gap-4">
          {renderList()}
          {records?.hidden && <p className="text-body-xs-regular text-tertiary">{getHiddenText(records.hidden)}</p>}
        </div>
      </DrawerBody>
      {records && (
        <DrawerFooter>
          <p className="flex w-full items-baseline justify-between gap-4 text-body-md-semibold text-primary">
            <span>{about}</span>
            <span className="tabular-nums">{getValueText(records.kind, records.value)}</span>
          </p>
        </DrawerFooter>
      )}
    </>
  );
}

/** What a number is made of, at the side of the page. */
export function NumberPanel(props: { number: TOpenNumber | undefined; onClose: () => void }) {
  const { number, onClose } = props;

  return (
    <RecordsPanel isOpen={Boolean(number)} title={number?.title ?? ""} about={number?.about ?? ""} onClose={onClose}>
      {number && <NumberRecords key={number.id} {...number} />}
    </RecordsPanel>
  );
}
