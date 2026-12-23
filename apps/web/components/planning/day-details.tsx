/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useImperativeHandle, useRef, useState } from "react";
import type { Ref } from "react";
// plane imports
import { Button } from "@makeplane/propel/components/button";
import { Popover, PopoverContent, PopoverTitle } from "@makeplane/propel/components/popover";
import { useTranslation } from "@plane/i18n";
import type { TBooking, TPlan } from "@plane/types";
import type { TDayLoad } from "@plane/utils";
import { addDays, cn, sumLoads } from "@plane/utils";
// components
import { useDuration } from "@/components/time-tracking/helper";
// local imports
import type { TPlanText } from "./helper";
import { getProjectColor, STRIPED } from "./helper";
import type { TPlanRow } from "./use-plan-rows";

/** The days of one row, counted from the first one on the board. */
export type TDayTarget = { row: string; first: number; last: number };

export type TDayDetailsHandle = {
  /** Pinned details stay open and take the focus. The others follow the pointer. */
  show: (target: TDayTarget, anchor: Element, isPinned: boolean) => void;
  /** Hides what follows the pointer. */
  leave: () => void;
  close: () => void;
};

type TDetails = TDayTarget & { anchor: Element; isPinned: boolean };

/** What's known about a row, also about the whole team. */
export type TRowDetails = {
  name: string;
  row: TPlanRow | null;
  loads: readonly TDayLoad[];
  /** Hours of placeholders that aren't in this sum. */
  placeholders: readonly TDayLoad[];
};

type Props = {
  ref: Ref<TDayDetailsHandle>;
  plan: TPlan;
  text: TPlanText;
  getDetails: (row: string) => TRowDetails | undefined;
  /** Null when the reader can't book this one. */
  onBook: (target: TDayTarget) => (() => void) | null;
  onOpenBooking: (booking: TBooking) => void;
  /** Pinned details were closed, with the keyboard or by going on with something else. */
  onClose: (isByKey: boolean) => void;
};

const HIDE_AFTER = 120;

const slice = (loads: readonly TDayLoad[], { first, last }: TDayTarget) => loads.slice(first, last + 1);

/** The hours of a booking on some of the days. */
const getMinutes = (booking: TBooking, { first, last }: TDayTarget) =>
  booking.hours.reduce((sum, minutes, place) => {
    const at = booking.from + place;
    return at >= first && at <= last ? sum + minutes : sum;
  }, 0);

/**
 * What fills a day and what's still free. The board has one of these for all its cells. It's also how you get to every
 * booking with the keyboard.
 */
export function DayDetails(props: Props) {
  const { ref, plan, text, getDetails, onBook, onOpenBooking, onClose } = props;
  // states
  const [details, setDetails] = useState<TDetails | null>(null);
  // refs
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  // hooks
  const { t } = useTranslation();
  const formatDuration = useDuration();

  const stay = () => clearTimeout(timer.current);
  const leave = () => {
    stay();
    timer.current = setTimeout(() => setDetails((current) => (current?.isPinned ? current : null)), HIDE_AFTER);
  };
  const close = () => {
    stay();
    setDetails(null);
  };

  useImperativeHandle(ref, () => ({
    show: (target, anchor, isPinned) => {
      stay();
      setDetails((current) => (current?.isPinned && !isPinned ? current : { ...target, anchor, isPinned }));
    },
    leave,
    close,
  }));

  const about = details && getDetails(details.row);
  if (!details || !about) return null;

  const { row } = about;
  const total = sumLoads(slice(about.loads, details));
  const placeholders = sumLoads(slice(about.placeholders, details)).booked;
  const over = total.booked - total.room;
  const hasRoom = row?.hasRoom ?? true;
  const first = addDays(plan.first, details.first);
  const last = addDays(plan.first, details.last);
  const isDay = first === last;
  const bars = row?.bars ?? [];
  const bookings = plan.bookings
    .filter((booking) => (row?.person ? booking.user_id : booking.placeholder_id) === row?.id)
    .map((booking) => ({ booking, minutes: getMinutes(booking, details) }))
    .filter(({ minutes }) => minutes);
  const busy = (row?.person ?? row?.placeholder)?.busy.slice(details.first, details.last + 1) ?? [];
  const busyMinutes = busy.reduce((sum, minutes) => sum + minutes, 0);
  const off = (row?.off ?? []).filter(({ at }) => at >= details.first && at <= details.last);
  const book = row && onBook(details);

  const balance = () => {
    if (!hasRoom) return null;
    if (over > 0) return t("planning.day.over", { hours: formatDuration(over) });
    return over ? t("planning.day.free", { hours: formatDuration(-over) }) : t("planning.day.full");
  };
  const isOff = hasRoom && !total.room && !total.booked;

  return (
    <Popover
      open
      onOpenChange={(open, { reason }) => {
        if (open) return;
        close();
        if (details.isPinned) onClose(reason === "escape-key");
      }}
    >
      <PopoverContent
        anchor={details.anchor}
        side="bottom"
        align="center"
        initialFocus={details.isPinned}
        finalFocus={false}
        onPointerEnter={stay}
        onPointerLeave={leave}
        aria-label={`${about.name}, ${isDay ? text.formatLongDay(first) : text.formatRange(first, last)}`}
      >
        <div className="flex w-72 flex-col gap-3">
          <div className="flex flex-col gap-0.5">
            <PopoverTitle>{isDay ? text.formatLongDay(first) : text.formatRange(first, last)}</PopoverTitle>
            <p className="text-caption-md-regular text-tertiary">{about.name}</p>
          </div>
          {isOff && !off.length ? (
            <p className="text-body-xs-regular text-secondary">{t("planning.day.off")}</p>
          ) : (
            <div className="flex flex-col gap-1">
              {(total.room > 0 || total.booked > 0) && (
                <p className="text-body-xs-regular text-secondary">
                  {hasRoom
                    ? t("planning.day.booked", {
                        booked: formatDuration(total.booked),
                        room: formatDuration(total.room),
                      })
                    : t("planning.day.booked_only", { booked: formatDuration(total.booked) })}
                  {hasRoom && (
                    <>
                      {", "}
                      <span className={cn("font-medium", over > 0 ? "text-danger-primary" : "text-primary")}>
                        {balance()}
                      </span>
                    </>
                  )}
                </p>
              )}
              {total.maybe > 0 && (
                <p className="text-body-xs-regular text-secondary">
                  {t("planning.day.maybe", { hours: formatDuration(total.maybe) })}
                </p>
              )}
              {off.map(({ at, name, minutes }) => (
                <p key={at} className="text-body-xs-regular text-secondary">
                  {t("planning.day.part_off", {
                    name: name ?? t("planning.day.time_off"),
                    hours: formatDuration(minutes),
                  })}
                </p>
              ))}
              {!row && placeholders > 0 && (
                <p className="text-body-xs-regular text-secondary">
                  {t("planning.day.placeholders", { hours: formatDuration(placeholders) })}
                </p>
              )}
            </div>
          )}
          {row && (bookings.length > 0 || busyMinutes > 0) && (
            <ul className="-mx-2 flex max-h-60 flex-col overflow-y-auto">
              {bookings.map(({ booking, minutes }) => (
                <li key={booking.id}>
                  <button
                    type="button"
                    className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left outline-none hover:bg-layer-1 focus-visible:ring-2 focus-visible:ring-accent-strong focus-visible:ring-inset"
                    onClick={() => {
                      close();
                      onOpenBooking(booking);
                    }}
                  >
                    <span
                      aria-hidden="true"
                      className={cn(
                        "h-4 w-1.5 shrink-0 rounded-full border-l-[6px]",
                        getProjectColor(booking.project_id),
                        !booking.is_firm && STRIPED
                      )}
                    />
                    <span className="flex min-w-0 grow flex-col">
                      <span className="truncate text-body-xs-medium text-primary">
                        {plan.projects.find(({ id }) => id === booking.project_id)?.name ??
                          t("planning.private_project")}
                      </span>
                      {(booking.work_item || booking.note) && (
                        <span className="truncate text-caption-md-regular text-tertiary">
                          {booking.work_item?.label ?? booking.note}
                        </span>
                      )}
                    </span>
                    <span className="shrink-0 text-right text-caption-md-regular text-secondary tabular-nums">
                      {formatDuration(minutes)}
                      {!booking.is_firm && <span className="block text-tertiary">{t("planning.maybe")}</span>}
                    </span>
                  </button>
                </li>
              ))}
              {busyMinutes > 0 && (
                <li className="flex items-center gap-2 px-2 py-1.5 text-body-xs-regular text-secondary">
                  <span aria-hidden="true" className="h-4 w-1.5 shrink-0 rounded-full bg-layer-3" />
                  <span className="grow">{t("planning.busy")}</span>
                  <span className="text-caption-md-regular tabular-nums">{formatDuration(busyMinutes)}</span>
                </li>
              )}
            </ul>
          )}
          {row && !bars.length && !isOff && !total.booked && (
            <p className="text-body-xs-regular text-tertiary">{t("planning.day.nothing")}</p>
          )}
          {book && (
            <Button
              variant="secondary"
              size="md"
              stretch="full"
              label={t("planning.day.book", { count: details.last - details.first + 1 })}
              onClick={() => {
                close();
                book();
              }}
            />
          )}
        </div>
      </PopoverContent>
    </Popover>
  );
}
