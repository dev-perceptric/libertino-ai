/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useState } from "react";
import type { ReactNode } from "react";
import { uniqBy } from "lodash-es";
import { observer } from "mobx-react";
import Link from "next/link";
// plane imports
import { Button } from "@makeplane/propel/components/button";
import { Icon } from "@makeplane/propel/components/icon";
import { IconButton } from "@makeplane/propel/components/icon-button";
import { InputField } from "@makeplane/propel/components/input-field";
import { Tooltip } from "@makeplane/propel/components/tooltip";
import { ChevronLeftOutline, ChevronRightOutline, UserMinusOutline } from "@makeplane/propel/icons";
import { EmptyStateDetailed } from "@plane/blocks/empty-state";
import { useTranslation } from "@plane/i18n";
import type { TTimeOffAway } from "@plane/types";
import { cn } from "@plane/utils";
// components
import { PortalListLoader, PortalLoadError } from "@/components/client-portal/portal/load-states";
import { PersonLabel } from "@/components/common/person-label";
import { getIntlLocale, parseDay, today } from "@/components/time-tracking/helper";
// hooks
import { useUserProfile } from "@/hooks/store/user";
import { useAway } from "@/hooks/use-time-off";
// local imports
import { KIND_COLORS, KIND_ICONS, sortByName, useDays } from "./helper";
import { getCells, getMonth, getMonthDays, getWeeks, groupByPerson } from "./month";
import type { TMonthDay } from "./month";
import type { useTimeOffAddress } from "./use-address";
import { useAwayLabel } from "./use-away-label";

const SEARCH_FROM = 10;

type TAddress = ReturnType<typeof useTimeOffAddress>;

/** Colleagues only see that someone's away, and where from. */
const getLook = ({ kind, away }: TTimeOffAway) => ({
  color: kind ? KIND_COLORS[kind.color] : KIND_COLORS.gray,
  MarkIcon: kind ? KIND_ICONS[kind.icon] : away ? UserMinusOutline : KIND_ICONS.home,
});

const WAITING = "border-dashed bg-transparent text-secondary";

type TMarkProps = {
  row: TTimeOffAway;
  className?: string;
  /** How much of each end stays empty, such as "50%". */
  startGap?: string;
  endGap?: string;
  children?: ReactNode;
};

/** Filled for time off, dashed for what still waits, an outline for people who work somewhere else. */
function Mark(props: TMarkProps) {
  const { row, className, startGap, endGap, children } = props;
  const { color, MarkIcon } = getLook(row);
  const isWaiting = row.state === "waiting";

  return (
    <span
      className={cn(
        "relative flex items-center gap-1 overflow-hidden rounded-md border border-current",
        color,
        "bg-transparent",
        isWaiting && WAITING,
        className
      )}
    >
      {row.away && (
        <span
          className={cn("absolute inset-0", isWaiting ? "bg-layer-1" : color)}
          style={{ insetInlineStart: startGap, insetInlineEnd: endGap }}
        />
      )}
      <MarkIcon className="relative size-3.5 shrink-0" />
      {children}
    </span>
  );
}

function Bar(props: { row: TTimeOffAway; days: TMonthDay[]; address: TAddress }) {
  const { row, days, address } = props;
  // hooks
  const { t } = useTranslation();
  const getLabel = useAwayLabel();
  const { formatDays } = useDays();
  // derived values
  const label = getLabel(row);
  const isHalfDay = row.first_day === row.last_day && row.first_is_half;
  const text = [
    label,
    formatDays(row),
    ...(isHalfDay ? [t("time_off.form.half_day")] : []),
    ...(row.state === "waiting" ? [t("time_off.states.waiting")] : []),
  ].join(", ");
  const isShort = days.length <= 2;
  const half = `${50 / days.length}%`;
  const mark = (
    <Mark
      row={row}
      className={cn("h-7 text-caption-md-medium", isShort ? "justify-center" : "px-1.5")}
      startGap={row.first_is_half && row.first_day === days[0]?.day ? half : undefined}
      endGap={row.last_is_half && row.last_day === days.at(-1)?.day ? half : undefined}
    >
      {!isShort && <span className="relative truncate">{label}</span>}
    </Mark>
  );

  if (!row.request_id)
    return (
      <Tooltip label={text}>
        <span className="block">
          <span aria-hidden="true">{mark}</span>
          <span className="sr-only">{text}</span>
        </span>
      </Tooltip>
    );
  return (
    <Tooltip label={text}>
      <Link
        href={address.getAddress({ request: row.request_id })}
        aria-label={text}
        className="block rounded-md outline-none focus-visible:ring-2 focus-visible:ring-accent-strong"
      >
        {mark}
      </Link>
    </Tooltip>
  );
}

/** What the bars of this month stand for. */
function Legend({ rows }: { rows: TTimeOffAway[] }) {
  // hooks
  const { t, currentLocale } = useTranslation();
  const getLabel = useAwayLabel();
  // derived values
  const waiting = rows.find(({ state }) => state === "waiting");
  const entries = uniqBy(
    rows.map((row) => ({ row: { ...row, state: undefined }, label: getLabel(row) })),
    ({ row, label }) => row.kind?.id ?? label
  );

  return (
    <ul
      aria-label={t("time_off.team.legend")}
      className="flex flex-wrap gap-x-4 gap-y-2 text-caption-md-regular text-secondary"
    >
      {sortByName(entries, ({ label }) => label, currentLocale).map(({ row, label }) => (
        <li key={row.kind?.id ?? label} className="flex items-center gap-1.5">
          <Mark row={row} className="size-5 justify-center" />
          {label}
        </li>
      ))}
      {waiting && (
        <li className="flex items-center gap-1.5">
          <span className="size-5 rounded-md border border-dashed border-current" />
          {t("time_off.states.waiting")}
        </li>
      )}
    </ul>
  );
}

type TViewProps = { people: ReturnType<typeof groupByPerson>; days: TMonthDay[]; address: TAddress };

/** A row per person and a column per day. */
function MonthTable(props: TViewProps & { caption: string }) {
  const { people, days, address, caption } = props;
  // hooks
  const { currentLocale } = useTranslation();
  // derived values
  const now = today();
  const weekday = new Intl.DateTimeFormat(getIntlLocale(currentLocale), { weekday: "narrow" });
  const full = new Intl.DateTimeFormat(getIntlLocale(currentLocale), { dateStyle: "full" });

  return (
    // Scrolls by itself, so the days stay on top of a long team
    <div className="max-h-[calc(100dvh-8rem)] scroll-pt-14 overflow-auto rounded-lg border border-subtle">
      <table className="w-full min-w-200 table-fixed border-collapse">
        <caption className="sr-only">{caption}</caption>
        <thead className="sticky top-0 z-10 bg-surface-1">
          <tr className="shadow-[0_1px_0_var(--border-subtle)]">
            <td className="w-44" />
            {days.map(({ day, isWeekend }) => (
              <th
                key={day}
                scope="col"
                aria-label={full.format(parseDay(day))}
                aria-current={day === now ? "date" : undefined}
                className={cn("py-1.5 text-center text-caption-md-regular", {
                  "bg-layer-1": isWeekend,
                  "text-tertiary": day !== now,
                  "text-accent-primary": day === now,
                })}
              >
                <span aria-hidden="true" className="flex flex-col items-center gap-0.5">
                  <span>{weekday.format(parseDay(day))}</span>
                  <span
                    className={cn("flex size-5 items-center justify-center rounded-full tabular-nums", {
                      "bg-accent-primary text-on-color": day === now,
                    })}
                  >
                    {Number(day.slice(-2))}
                  </span>
                </span>
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-subtle">
          {people.map(({ person, rows }) => (
            <tr key={person.id}>
              <th scope="row" className="font-normal px-3 py-2 text-left">
                <PersonLabel name={person.name} avatarUrl={person.avatar_url} />
              </th>
              {getCells(days, rows, now).map((cell) => (
                <td
                  key={cell.days[0]?.day}
                  colSpan={cell.days.length}
                  className={cn("px-0.5", { "bg-layer-1": cell.rows.length === 0 && cell.days[0]?.isWeekend })}
                >
                  <div className="flex flex-col gap-0.5 empty:hidden">
                    {cell.rows.map((row) => (
                      <Bar
                        key={row.request_id ?? `${row.first_day}-${row.away}`}
                        row={row}
                        days={cell.days}
                        address={address}
                      />
                    ))}
                  </div>
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** The same for a phone: who's away in each week. */
function MonthList(props: TViewProps & { weekStartsOn: number }) {
  const { people, days, address, weekStartsOn } = props;
  // hooks
  const { t } = useTranslation();
  const getLabel = useAwayLabel();
  const { formatDays } = useDays();
  // derived values
  const now = today();
  const weeks = getWeeks(days, weekStartsOn).flatMap((week) => {
    const first = week[0] ?? now;
    const last = week.at(-1) ?? now;
    const rows = people.flatMap((group) =>
      group.rows.filter((row) => row.first_day <= last && (row.last_day ?? now) >= first)
    );
    return rows.length > 0 ? [{ first, last, rows }] : [];
  });

  return (
    <div className="flex flex-col gap-5">
      {weeks.map(({ first, last, rows }) => (
        <section key={first} className="flex flex-col gap-2">
          <h3 className="flex items-center gap-2 text-body-xs-medium text-secondary">
            {formatDays({ first_day: first, last_day: last })}
            {first <= now && now <= last && <span className="text-accent-primary">{t("time_off.team.this_week")}</span>}
          </h3>
          <ul className="flex flex-col divide-y divide-subtle rounded-lg border border-subtle">
            {rows.map((row) => {
              const text = [
                getLabel(row),
                formatDays(row),
                ...(row.state === "waiting" ? [t("time_off.states.waiting")] : []),
              ].join(" · ");
              return (
                <li key={`${row.person.id}-${row.first_day}-${row.state}`} className="flex flex-col gap-1 px-4 py-3">
                  <PersonLabel name={row.person.name} avatarUrl={row.person.avatar_url} />
                  {row.request_id ? (
                    <Link
                      href={address.getAddress({ request: row.request_id })}
                      className="rounded-sm text-body-xs-regular text-secondary underline outline-none focus-visible:ring-2 focus-visible:ring-accent-strong"
                    >
                      {text}
                    </Link>
                  ) : (
                    <span className="text-body-xs-regular text-secondary">{text}</span>
                  )}
                </li>
              );
            })}
          </ul>
        </section>
      ))}
    </div>
  );
}

/** Who's away in a month. Colleagues see that someone isn't there, and only who decides sees why. */
export const TeamMonth = observer(function TeamMonth(props: { workspaceSlug: string; address: TAddress }) {
  const { workspaceSlug, address } = props;
  // states
  const [first, setFirst] = useState(() => getMonth(today()));
  const [query, setQuery] = useState("");
  // hooks
  const { data: userProfile } = useUserProfile();
  const days = getMonthDays(first);
  const { data, error, isValidating, mutate } = useAway(workspaceSlug, first, days.at(-1)?.day);
  const { formatMonth } = useDays();
  const { t, currentLocale } = useTranslation();
  // derived values
  const month = formatMonth(first);
  const everyone = groupByPerson(data?.people ?? [], currentLocale);
  const wanted = query.trim().toLocaleLowerCase();
  const people = everyone.filter(({ person }) => person.name.toLocaleLowerCase().includes(wanted));

  const renderMonth = () => {
    if (!data) return error ? <PortalLoadError onRetry={() => void mutate()} /> : <PortalListLoader />;
    if (everyone.length === 0)
      return (
        <EmptyStateDetailed
          align="center"
          assetKey="members"
          title={t("time_off.team.empty_title")}
          description={t("time_off.team.empty_description")}
        />
      );
    if (people.length === 0)
      return <p className="py-4 text-body-xs-regular text-tertiary">{t("common.search.no_matches_found")}</p>;
    return (
      <>
        <div className="hidden flex-col gap-3 md:flex">
          <Legend rows={people.flatMap(({ rows }) => rows)} />
          <MonthTable people={people} days={days} address={address} caption={t("time_off.team.caption", { month })} />
        </div>
        <div className="md:hidden">
          <MonthList people={people} days={days} address={address} weekStartsOn={userProfile?.start_of_the_week ?? 1} />
        </div>
      </>
    );
  };

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-2">
        <h2 aria-live="polite" className="min-w-40 text-h5-semibold text-primary first-letter:uppercase">
          {month}
        </h2>
        <IconButton
          variant="secondary"
          size="md"
          aria-label={t("time_off.team.previous")}
          icon={<Icon icon={ChevronLeftOutline} />}
          onClick={() => setFirst(getMonth(first, -1))}
        />
        <IconButton
          variant="secondary"
          size="md"
          aria-label={t("time_off.team.next")}
          icon={<Icon icon={ChevronRightOutline} />}
          onClick={() => setFirst(getMonth(first, 1))}
        />
        <Button
          variant="secondary"
          size="md"
          stretch="auto"
          label={t("time_off.form.today")}
          disabled={first === getMonth(today())}
          onClick={() => setFirst(getMonth(today()))}
        />
        {everyone.length > SEARCH_FROM && (
          <div className="w-full sm:ml-auto sm:w-56">
            <InputField
              size="lg"
              orientation="vertical"
              type="search"
              aria-label={t("approvals.away.find")}
              placeholder={t("approvals.away.find")}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </div>
        )}
      </div>
      {/* The month before stays readable until this one is here */}
      <div aria-busy={isValidating}>{renderMonth()}</div>
    </div>
  );
});
