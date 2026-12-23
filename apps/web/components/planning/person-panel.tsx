/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import Link from "next/link";
import { chunk, sortBy } from "lodash-es";
// plane imports
import { Avatar } from "@makeplane/propel/components/avatar";
import { Button } from "@makeplane/propel/components/button";
import { Drawer, DrawerPanel, DrawerTitle } from "@makeplane/propel/components/drawer";
import { Icon } from "@makeplane/propel/components/icon";
import { IconButton } from "@makeplane/propel/components/icon-button";
import { CloseOutline, CopyOutline } from "@makeplane/propel/icons";
import { useTranslation } from "@plane/i18n";
import type { TBooking, TPlan, TPlanPerson, TPlanPlaceholder } from "@plane/types";
import { addDays, cn, getDayLoads, getFileURL, sumLoads } from "@plane/utils";
// components
import { today, useDuration } from "@/components/time-tracking/helper";
import { useHoursText } from "@/components/working-hours/helper";
// hooks
import { useWorkingHours } from "@/hooks/use-working-hours";
// local imports
import { DAYS_IN_WEEK, findRow, getProjectColor, getRowId, STRIPED, usePlanText } from "./helper";
import { getBalance } from "./person-row";

type Props = {
  workspaceSlug: string;
  plan: TPlan;
  /** Of a person or a placeholder. */
  rowId: string | null;
  readerId: string | undefined;
  isAdmin: boolean;
  onClose: () => void;
  onOpenBooking: (booking: TBooking) => void;
  onCopyWeek: (rowId: string, firstDay: string) => void;
  onGive: (placeholder: TPlanPlaceholder) => void;
  onEdit: (placeholder: TPlanPlaceholder) => void;
  onDelete: (placeholder: TPlanPlaceholder) => void;
};

const isPerson = (row: TPlanPerson | TPlanPlaceholder): row is TPlanPerson => "off" in row;

/** One week as a bar: how much of it is booked, and red for what's over. */
function WeekBar(props: { room: number; booked: number; over: number }) {
  const { room, booked, over } = props;
  const most = Math.max(room, booked, 1);

  return (
    <span aria-hidden="true" className="flex h-1.5 w-full overflow-hidden rounded-full bg-layer-3">
      <span className="bg-accent-primary" style={{ width: `${((booked - over) / most) * 100}%` }} />
      <span className="bg-danger-primary" style={{ width: `${(over / most) * 100}%` }} />
    </span>
  );
}

function PanelContent(props: Props & { row: TPlanPerson | TPlanPlaceholder }) {
  const { workspaceSlug, plan, row, readerId, isAdmin, onClose, onOpenBooking, onCopyWeek, onGive, onEdit, onDelete } =
    props;
  const person = isPerson(row) ? row : null;
  const placeholder = isPerson(row) ? null : row;
  // hooks
  const { t } = useTranslation();
  const text = usePlanText();
  const formatDuration = useDuration();
  const { formatTotal } = useHoursText();
  const { data: hours } = useWorkingHours(workspaceSlug, Boolean(person) && (isAdmin || row.id === readerId));
  // derived values
  const bookings = plan.bookings.filter((booking) => getRowId(booking) === row.id);
  const loads = getDayLoads({ ...row, room: row.room ?? Array.from({ length: plan.days }, () => 0) }, bookings);
  const weeks = chunk(loads, DAYS_IN_WEEK).map((week, place) => ({
    first: addDays(plan.first, place * DAYS_IN_WEEK),
    load: sumLoads(week),
    balance: getBalance(week),
  }));
  const coming = sortBy(
    bookings.filter(({ last_day }) => last_day >= today()),
    "first_day"
  );
  const daysOff = person?.off ?? [];
  const pattern = hours?.people.find(({ user_id }) => user_id === row.id);
  const canCopy = plan.can.book || (plan.can.book_self && row.id === readerId);

  const heading = "text-body-xs-semibold text-primary";

  return (
    <div className="flex h-full min-h-0 flex-col">
      <header className="flex items-center gap-3 border-b border-subtle p-4">
        <span aria-hidden="true">
          <Avatar size="lg" src={getFileURL(person?.avatar_url ?? "")} alt="" fallback={row.name.charAt(0)} />
        </span>
        <div className="flex min-w-0 grow flex-col">
          <DrawerTitle>{row.name}</DrawerTitle>
          <p className="truncate text-caption-md-regular text-tertiary">
            {placeholder ? placeholder.role || t("planning.placeholder_row") : pattern && formatTotal(pattern)}
          </p>
        </div>
        <IconButton
          variant="ghost"
          size="md"
          aria-label={t("close")}
          icon={<Icon icon={CloseOutline} />}
          onClick={onClose}
        />
      </header>
      <div className="flex min-h-0 grow flex-col gap-6 overflow-y-auto p-4">
        {person?.has_left && <p className="text-body-xs-regular text-danger-primary">{t("planning.left")}</p>}
        <section className="flex flex-col gap-2">
          <h3 className={heading}>{t("planning.person.per_week")}</h3>
          <ul className="flex flex-col gap-3">
            {weeks.map(({ first, load: { room, booked }, balance: { free, over } }) => (
              <li key={first} className="flex items-center gap-2">
                <div className="flex min-w-0 grow flex-col gap-1">
                  <div className="flex justify-between gap-2 text-caption-md-regular tabular-nums">
                    <span className="text-secondary">{text.formatRange(first, addDays(first, DAYS_IN_WEEK - 1))}</span>
                    <span className={over ? "text-danger-primary" : "text-tertiary"}>
                      {row.room === null && t("planning.day.booked_only", { booked: formatDuration(booked) })}
                      {row.room !== null && over > 0 && t("planning.day.over", { hours: formatDuration(over) })}
                      {row.room !== null &&
                        !over &&
                        free > 0 &&
                        t("planning.day.free", { hours: formatDuration(free) })}
                      {row.room !== null && !over && !free && t("planning.day.full")}
                    </span>
                  </div>
                  <WeekBar room={room} booked={booked} over={row.room === null ? 0 : over} />
                </div>
                {canCopy && !person?.has_left && (
                  <IconButton
                    variant="ghost"
                    size="sm"
                    aria-label={t("planning.change.copy_week")}
                    icon={<Icon icon={CopyOutline} />}
                    disabled={!booked}
                    onClick={() => onCopyWeek(row.id, first)}
                  />
                )}
              </li>
            ))}
          </ul>
        </section>
        <section className="flex flex-col gap-2">
          <h3 className={heading}>{t("planning.person.coming")}</h3>
          {coming.length ? (
            <ul className="-mx-2 flex flex-col">
              {coming.map((booking) => (
                <li key={booking.id}>
                  <button
                    type="button"
                    className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left outline-none hover:bg-layer-1 focus-visible:ring-2 focus-visible:ring-accent-strong focus-visible:ring-inset"
                    onClick={() => onOpenBooking(booking)}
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
                      <span className="text-caption-md-regular text-tertiary">
                        {text.formatRange(booking.first_day, booking.last_day)}
                        {!booking.is_firm && `, ${t("planning.maybe")}`}
                      </span>
                    </span>
                    <span className="shrink-0 text-caption-md-regular text-secondary tabular-nums">
                      {formatDuration(booking.all_minutes)}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-body-xs-regular text-tertiary">{t("planning.person.nothing")}</p>
          )}
        </section>
        {daysOff.length > 0 && (
          <section className="flex flex-col gap-2">
            <h3 className={heading}>{t("planning.person.days_off")}</h3>
            <ul className="flex flex-col gap-1">
              {daysOff.map(({ at, name, kind, minutes }) => (
                <li key={`${at}-${kind}`} className="flex justify-between gap-2 text-body-xs-regular text-secondary">
                  <span className="truncate">
                    {text.formatDay(addDays(plan.first, at))}, {name ?? t("planning.day.time_off")}
                  </span>
                  <span className="shrink-0 text-tertiary tabular-nums">{formatDuration(minutes)}</span>
                </li>
              ))}
            </ul>
          </section>
        )}
      </div>
      <footer className="flex flex-wrap gap-2 border-t border-subtle p-4">
        {person && !person.has_left && (
          <Link
            href={`/${workspaceSlug}/profile/${row.id}/`}
            className="rounded-sm text-body-xs-medium text-accent-primary outline-none hover:underline focus-visible:ring-2 focus-visible:ring-accent-strong"
          >
            {t("planning.person.profile")}
          </Link>
        )}
        {placeholder && plan.can.book && (
          <Button
            variant="primary"
            size="md"
            stretch="auto"
            label={t("planning.placeholder.give")}
            disabled={!bookings.length}
            onClick={() => onGive(placeholder)}
          />
        )}
        {placeholder && plan.can.manage && (
          <>
            <Button
              variant="secondary"
              size="md"
              stretch="auto"
              label={t("edit")}
              onClick={() => onEdit(placeholder)}
            />
            <Button
              variant="danger-outline"
              size="md"
              stretch="auto"
              label={t("delete")}
              onClick={() => onDelete(placeholder)}
            />
          </>
        )}
      </footer>
    </div>
  );
}

/** One person or placeholder: how full their weeks are, and what's coming up. */
export function PersonPanel(props: Props) {
  const { plan, rowId, onClose } = props;
  // derived values
  const row = rowId ? findRow(plan, rowId) : undefined;

  return (
    <Drawer open={Boolean(row)} modal={false} disablePointerDismissal onOpenChange={(open) => !open && onClose()}>
      <DrawerPanel variant="overlay" side="end" size="sm">
        {row && <PanelContent {...props} row={row} />}
      </DrawerPanel>
    </Drawer>
  );
}
