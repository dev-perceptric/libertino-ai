/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import { sortBy } from "lodash-es";
// plane imports
import { Button } from "@makeplane/propel/components/button";
import { Icon } from "@makeplane/propel/components/icon";
import { IconButton } from "@makeplane/propel/components/icon-button";
import { Tab, Tabs, TabsList } from "@makeplane/propel/components/tabs";
import { ChevronLeftOutline, ChevronRightOutline } from "@makeplane/propel/icons";
import { EmptyStateCompact } from "@plane/blocks/empty-state";
import { useTranslation } from "@plane/i18n";
import type { TBooking, TPlan } from "@plane/types";
import type { TDayLoad } from "@plane/utils";
import { addDays, cn, getWeekStart } from "@plane/utils";
// components
import { PortalListLoader } from "@/components/client-portal/portal/load-states";
import { today, useDuration } from "@/components/time-tracking/helper";
// local imports
import { Balance } from "./balance";
import { DAYS_IN_WEEK, FADED, getPlanDays, getProjectColor, MAYBE_LINE, usePlanText } from "./helper";
import { PlanFilters } from "./plan-filters";
import { PlanSort } from "./plan-toolbar";
import { RowPicture } from "./row-picture";
import type { TPlanRow, TPlanRows } from "./use-plan-rows";
import type { TPlanViewState } from "./use-plan-view";
import { countFilters, NO_FILTERS } from "./use-plan-view";

const GROUPINGS = ["person", "day"] as const;
type TGrouping = (typeof GROUPINGS)[number];

type Props = {
  workspaceSlug: string;
  plan: TPlan | undefined;
  rows: TPlanRows | undefined;
  view: TPlanViewState;
  startsOn: number;
  canBook: boolean;
  /** What to do first, on a plan with nothing on it. */
  hint: ReactNode;
  picked: ReadonlySet<string>;
  onChange: (changes: Partial<TPlanViewState>) => void;
  onPick: (booking: TBooking) => void;
  onOpenBooking: (booking: TBooking) => void;
  onOpenRow: (rowId: string) => void;
  onBook: () => void;
};

/** A small picture and the name, with what's free or over next to it. */
function RowHead(props: { row: TPlanRow; loads: readonly TDayLoad[]; isAway?: boolean; onOpen: () => void }) {
  const { row, loads, isAway, onOpen } = props;
  // hooks
  const { t } = useTranslation();

  return (
    <button
      type="button"
      className="flex min-h-11 w-full items-center gap-2 rounded-md text-left outline-none focus-visible:ring-2 focus-visible:ring-accent-strong"
      onClick={onOpen}
    >
      <RowPicture person={row.person} placeholder={row.placeholder} size="md" />
      <span className="flex min-w-0 grow flex-col">
        <span className="truncate text-body-sm-medium text-primary">{row.name}</span>
        {row.placeholder && (
          <span className="truncate text-caption-md-regular text-tertiary">
            {row.placeholder.role || t("planning.placeholder_row")}
          </span>
        )}
      </span>
      <span className="shrink-0 text-body-xs-regular text-tertiary tabular-nums">
        {isAway && t("planning.day.time_off")}
        {!isAway && row.hasRoom && <Balance loads={loads} />}
      </span>
    </button>
  );
}

type LineProps = {
  plan: TPlan;
  booking: TBooking;
  about: string;
  minutes: number;
  isFaded: boolean;
  /** Undefined while nothing is being picked. */
  isPicked: boolean | undefined;
  onClick: () => void;
};

/** One booking as a line you can tap. */
function BookingLine(props: LineProps) {
  const { plan, booking, about, minutes, isFaded, isPicked, onClick } = props;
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
        isFaded ? FADED : getProjectColor(booking.project_id),
        !booking.is_firm && MAYBE_LINE,
        isPicked && "ring-2 ring-accent-strong"
      )}
      aria-pressed={isPicked}
      onClick={onClick}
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
  const { workspaceSlug, plan, rows, view, startsOn, canBook, hint, picked } = props;
  const { onChange, onPick, onOpenBooking, onOpenRow, onBook } = props;
  // states
  const [by, setBy] = useState<TGrouping>("person");
  /** Goes up with every tap on Today, also when that week is on screen already. */
  const [todayTaps, setTodayTaps] = useState(0);
  // refs
  const listRef = useRef<HTMLDivElement>(null);
  const todayRef = useRef<HTMLLIElement>(null);
  // hooks
  const { t } = useTranslation();
  const text = usePlanText();
  // derived values
  const isFiltered = countFilters(view) > 0;
  const isNobody = Boolean(rows && isFiltered && !rows.rows.length);
  const isPicking = picked.size > 0;
  // While a week loads, the one before is still there
  const first = plan?.first ?? view.first;

  // By day starts at today, and any other week at its first day
  useEffect(() => {
    const list = listRef.current;
    if (!list || by !== "day") return;
    const day = todayRef.current;
    list.scrollTop = day ? day.getBoundingClientRect().top - list.getBoundingClientRect().top + list.scrollTop : 0;
  }, [by, first, todayTaps]);

  const renderLine = (row: TPlanRow, booking: TBooking, about: string, minutes: number) =>
    plan && (
      <BookingLine
        key={booking.id}
        plan={plan}
        booking={booking}
        about={about}
        minutes={minutes}
        isFaded={Boolean(row.shown && !row.shown.has(booking.project_id))}
        isPicked={isPicking && booking.can_change ? picked.has(booking.id) : undefined}
        onClick={() => (isPicking && booking.can_change ? onPick(booking) : onOpenBooking(booking))}
      />
    );

  const renderPerson = (row: TPlanRow) => (
    <li key={row.key} className="flex flex-col gap-1.5 py-3">
      <RowHead row={row} loads={row.loads} onOpen={() => onOpenRow(row.id)} />
      {row.bars.map((bar) => {
        if (bar.kind !== "booking") return null;
        const { booking } = bar;
        const days = text.formatRange(booking.first_day, booking.last_day);
        const about = [days, !booking.is_firm && t("planning.maybe")].filter(Boolean).join(", ");
        return renderLine(row, booking, about, booking.hours.reduce(add, 0));
      })}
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
      <li key={day} ref={day === today() ? todayRef : undefined} className="flex flex-col gap-2 py-4">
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
                  if (bar.kind !== "booking") return null;
                  const { booking } = bar;
                  const minutes = booking.hours[at - booking.from] ?? 0;
                  if (!minutes) return null;
                  const about = [!booking.is_firm && t("planning.maybe"), booking.work_item?.label ?? booking.note];
                  return renderLine(row, booking, about.filter(Boolean).join(", "), minutes);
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
            onClick={() => onChange({ first: addDays(view.first, -DAYS_IN_WEEK) })}
          />
          <p aria-live="polite" className="grow text-center text-body-sm-medium text-primary">
            {text.formatRange(view.first, addDays(view.first, DAYS_IN_WEEK - 1))}
          </p>
          <IconButton
            variant="ghost"
            size="lg"
            aria-label={t("planning.later")}
            icon={<Icon icon={ChevronRightOutline} />}
            onClick={() => onChange({ first: addDays(view.first, DAYS_IN_WEEK) })}
          />
          <Button
            variant="secondary"
            size="lg"
            stretch="auto"
            label={t("planning.today")}
            onClick={() => {
              onChange({ first: getWeekStart(today(), startsOn) });
              setTodayTaps((taps) => taps + 1);
            }}
          />
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <PlanSort size="lg" value={view.sort} onChange={(sort) => onChange({ sort })} />
          {plan && <PlanFilters workspaceSlug={workspaceSlug} plan={plan} view={view} size="lg" onChange={onChange} />}
        </div>
      </div>
      {hint && (
        <div className="shrink-0 border-b border-subtle bg-layer-1 px-page-x py-2 text-body-xs-regular text-secondary">
          {hint}
        </div>
      )}
      {/* The bar for what's picked lies over the end of the list */}
      <div ref={listRef} className={cn("min-h-0 grow overflow-y-auto px-page-x", isPicking ? "pb-36" : "pb-4")}>
        {isNobody && (
          <EmptyStateCompact
            assetKey="search"
            title={t("planning.empty.filter")}
            actions={[{ label: t("planning.empty.clear"), variant: "secondary", onClick: () => onChange(NO_FILTERS) }]}
            rootClassName="py-16"
          />
        )}
        {rows && !isNobody && (
          <ul aria-label={t("planning.phone.list")} className="flex flex-col divide-y divide-subtle">
            {by === "person"
              ? rows.rows.map(renderPerson)
              : getPlanDays(first, DAYS_IN_WEEK).map((day, at) => renderDay(day, at))}
          </ul>
        )}
        {!rows && (
          <div className="py-4">
            <PortalListLoader />
          </div>
        )}
      </div>
      {canBook && !isPicking && (
        <div className="shrink-0 border-t border-subtle bg-surface-1 px-page-x py-3">
          <Button variant="primary" size="lg" stretch="full" label={t("planning.book.action")} onClick={onBook} />
        </div>
      )}
    </div>
  );
}
