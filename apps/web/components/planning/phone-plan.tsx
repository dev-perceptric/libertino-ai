/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useState } from "react";
import { sortBy } from "lodash-es";
// plane imports
import { Avatar } from "@makeplane/propel/components/avatar";
import { Button } from "@makeplane/propel/components/button";
import { Icon } from "@makeplane/propel/components/icon";
import { IconButton } from "@makeplane/propel/components/icon-button";
import { Tab, Tabs, TabsList } from "@makeplane/propel/components/tabs";
import { ChevronLeftOutline, ChevronRightOutline } from "@makeplane/propel/icons";
import { useTranslation } from "@plane/i18n";
import type { TBooking, TPlan } from "@plane/types";
import type { TDayLoad } from "@plane/utils";
import { addDays, cn, getFileURL, getWeekStart } from "@plane/utils";
// components
import { PortalListLoader } from "@/components/client-portal/portal/load-states";
import { today, useDuration } from "@/components/time-tracking/helper";
// local imports
import { DAYS_IN_WEEK, getPlanDays, getProjectColor, STRIPED, usePlanText } from "./helper";
import { getBalance, useBalanceText } from "./person-row";
import type { TPlanRow, TPlanRows } from "./use-plan-rows";

const GROUPINGS = ["person", "day"] as const;
type TGrouping = (typeof GROUPINGS)[number];

type Props = {
  plan: TPlan | undefined;
  rows: TPlanRows | undefined;
  /** The first day of the week on screen. */
  first: string;
  startsOn: number;
  canBook: boolean;
  onChangeWeek: (first: string) => void;
  onOpenBooking: (booking: TBooking) => void;
  onOpenRow: (rowId: string) => void;
  onBook: () => void;
};

/** A small picture and the name, with what's free or over next to it. */
function RowHead(props: { row: TPlanRow; loads: readonly TDayLoad[]; isAway?: boolean; onOpen: () => void }) {
  const { row, loads, isAway, onOpen } = props;
  // hooks
  const { t } = useTranslation();
  const getBalanceText = useBalanceText();
  // derived values
  const { over } = getBalance(loads);

  return (
    <button
      type="button"
      className="flex min-h-11 w-full items-center gap-2 rounded-md text-left outline-none focus-visible:ring-2 focus-visible:ring-accent-strong"
      onClick={onOpen}
    >
      <span aria-hidden="true" className="shrink-0">
        <Avatar size="md" src={getFileURL(row.person?.avatar_url ?? "")} alt="" fallback={row.name.charAt(0)} />
      </span>
      <span className="min-w-0 grow truncate text-body-sm-medium text-primary">{row.name}</span>
      <span
        className={cn(
          "shrink-0 text-body-xs-regular tabular-nums",
          over ? "font-medium text-danger-primary" : "text-tertiary"
        )}
      >
        {isAway && t("planning.day.time_off")}
        {!isAway && (row.hasRoom ? getBalanceText(loads) : t("planning.placeholder_row"))}
      </span>
    </button>
  );
}

/** One booking as a line you can tap. */
function BookingLine(props: { plan: TPlan; booking: TBooking; about: string; minutes: number; onOpen: () => void }) {
  const { plan, booking, about, minutes, onOpen } = props;
  // hooks
  const { t } = useTranslation();
  const formatDuration = useDuration();
  // derived values
  const project = plan.projects.find(({ id }) => id === booking.project_id)?.name ?? t("planning.private_project");

  return (
    <button
      type="button"
      className={cn(
        "flex min-h-11 w-full items-center gap-2 rounded-md border-l-[3px] px-3 py-1.5 text-left outline-none focus-visible:ring-2 focus-visible:ring-accent-strong",
        getProjectColor(booking.project_id),
        !booking.is_firm && STRIPED
      )}
      onClick={onOpen}
    >
      <span className="flex min-w-0 grow flex-col">
        <span className="truncate text-body-xs-medium">{project}</span>
        {about && <span className="truncate text-caption-md-regular">{about}</span>}
      </span>
      <span className="shrink-0 text-body-xs-medium tabular-nums">{formatDuration(minutes)}</span>
    </button>
  );
}

function BusyLine(props: { minutes: number }) {
  const { minutes } = props;
  // hooks
  const { t } = useTranslation();
  const formatDuration = useDuration();

  return (
    <p className="flex min-h-9 items-center justify-between rounded-md bg-layer-3 px-3 text-body-xs-medium text-secondary">
      <span>{t("planning.busy")}</span>
      <span className="tabular-nums">{formatDuration(minutes)}</span>
    </p>
  );
}

const add = (sum: number, minutes: number) => sum + minutes;

const getBusy = (row: TPlanRow, from = 0, until = DAYS_IN_WEEK) =>
  (row.person ?? row.placeholder)?.busy.slice(from, until).reduce(add, 0) ?? 0;

/** The plan on a phone: a list for one week. */
export function PhonePlan(props: Props) {
  const { plan, rows, first, startsOn, canBook, onChangeWeek, onOpenBooking, onOpenRow, onBook } = props;
  // states
  const [by, setBy] = useState<TGrouping>("person");
  // hooks
  const { t } = useTranslation();
  const text = usePlanText();
  // derived values
  const last = addDays(first, DAYS_IN_WEEK - 1);

  const renderPerson = (row: TPlanRow) => (
    <li key={row.key} className="flex flex-col gap-1.5 py-3">
      <RowHead row={row} loads={row.loads} onOpen={() => onOpenRow(row.id)} />
      {plan &&
        row.bars.map(
          (bar) =>
            bar.kind === "booking" && (
              <BookingLine
                key={bar.key}
                plan={plan}
                booking={bar.booking}
                about={[
                  text.formatRange(bar.booking.first_day, bar.booking.last_day),
                  !bar.booking.is_firm && t("planning.maybe"),
                ]
                  .filter(Boolean)
                  .join(", ")}
                minutes={bar.booking.hours.reduce(add, 0)}
                onOpen={() => onOpenBooking(bar.booking)}
              />
            )
        )}
      {getBusy(row) > 0 && <BusyLine minutes={getBusy(row)} />}
      {row.off.map(({ at, name }) => (
        <p key={at} className="px-3 text-body-xs-regular text-tertiary">
          {text.formatDay(addDays(first, at))}, {name ?? t("planning.day.time_off")}
        </p>
      ))}
    </li>
  );

  const renderDay = (day: string, at: number) => {
    if (!plan || !rows) return null;
    const isAway = (row: TPlanRow) => row.off.some((off) => off.at === at) && !row.loads[at]?.room;
    const here = rows.rows.filter((row) => row.loads[at]?.room || row.loads[at]?.booked || isAway(row));
    return (
      <li key={day} className="flex flex-col gap-2 py-4">
        <h2
          aria-current={day === today() ? "date" : undefined}
          className={cn("text-body-sm-semibold", day === today() ? "text-accent-primary" : "text-primary")}
        >
          {text.formatLongDay(day)}
        </h2>
        {here.length ? (
          <ul className="flex flex-col gap-2">
            {sortBy(here, isAway).map((row) => (
              <li key={row.key} className="flex flex-col gap-1.5">
                <RowHead
                  row={row}
                  loads={row.loads.slice(at, at + 1)}
                  isAway={isAway(row)}
                  onOpen={() => onOpenRow(row.id)}
                />
                {row.bars.map((bar) => {
                  const minutes = bar.kind === "booking" ? (bar.booking.hours[at - bar.booking.from] ?? 0) : 0;
                  if (bar.kind !== "booking" || !minutes) return null;
                  return (
                    <BookingLine
                      key={bar.key}
                      plan={plan}
                      booking={bar.booking}
                      about={bar.booking.work_item?.label ?? bar.booking.note}
                      minutes={minutes}
                      onOpen={() => onOpenBooking(bar.booking)}
                    />
                  );
                })}
                {getBusy(row, at, at + 1) > 0 && <BusyLine minutes={getBusy(row, at, at + 1)} />}
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-body-xs-regular text-tertiary">{t("planning.phone.nobody")}</p>
        )}
      </li>
    );
  };

  return (
    <div className="flex min-h-0 grow flex-col">
      <div className="flex shrink-0 flex-col gap-2 border-b border-subtle px-page-x py-2">
        <Tabs variant="contained" stretch="full" value={by} onValueChange={(value) => setBy(value as TGrouping)}>
          <TabsList aria-label={t("planning.by.label")}>
            {GROUPINGS.map((value) => (
              <Tab key={value} value={value} label={t(`planning.by.${value}`)} />
            ))}
          </TabsList>
        </Tabs>
        <div className="flex items-center gap-1">
          <IconButton
            variant="ghost"
            size="lg"
            aria-label={t("planning.earlier")}
            icon={<Icon icon={ChevronLeftOutline} />}
            onClick={() => onChangeWeek(addDays(first, -DAYS_IN_WEEK))}
          />
          <p aria-live="polite" className="grow text-center text-body-sm-medium text-primary">
            {text.formatRange(first, last)}
          </p>
          <IconButton
            variant="ghost"
            size="lg"
            aria-label={t("planning.later")}
            icon={<Icon icon={ChevronRightOutline} />}
            onClick={() => onChangeWeek(addDays(first, DAYS_IN_WEEK))}
          />
          <Button
            variant="secondary"
            size="lg"
            stretch="auto"
            label={t("planning.today")}
            onClick={() => onChangeWeek(getWeekStart(today(), startsOn))}
          />
        </div>
      </div>
      <div className="min-h-0 grow overflow-y-auto px-page-x pb-4">
        {rows && plan ? (
          <ul aria-label={t("planning.phone.list")} className="flex flex-col divide-y divide-subtle">
            {by === "person"
              ? rows.rows.map(renderPerson)
              : getPlanDays(first, DAYS_IN_WEEK).map((day, at) => renderDay(day, at))}
          </ul>
        ) : (
          <div className="py-4">
            <PortalListLoader />
          </div>
        )}
      </div>
      {canBook && (
        <div className="shrink-0 border-t border-subtle bg-surface-1 px-page-x py-3">
          <Button variant="primary" size="lg" stretch="full" label={t("planning.book.action")} onClick={onBook} />
        </div>
      )}
    </div>
  );
}
