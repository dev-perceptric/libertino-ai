/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useState } from "react";
import { observer } from "mobx-react";
import Link from "next/link";
// plane imports
import { Button } from "@makeplane/propel/components/button";
import { Icon } from "@makeplane/propel/components/icon";
import { IconButton } from "@makeplane/propel/components/icon-button";
import { InputField } from "@makeplane/propel/components/input-field";
import { ChevronLeftOutline, ChevronRightOutline } from "@makeplane/propel/icons";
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
import { KIND_COLORS, useDays } from "./helper";
import { getCells, getMonth, getMonthDays, getWeeks, groupByPerson } from "./month";
import type { TMonthDay } from "./month";
import type { useTimeOffAddress } from "./use-address";
import { useAwayLabel } from "./use-away-label";

const SEARCH_FROM = 10;

type TAddress = ReturnType<typeof useTimeOffAddress>;

/** Dashed for what still waits, stripes for people who work somewhere else. */
const getBarClassName = (row: TTimeOffAway) => {
  const color = row.kind ? KIND_COLORS[row.kind.color] : "bg-label-grey-bg text-label-grey-text";
  if (row.state === "waiting") return "border border-dashed border-strong bg-transparent text-secondary";
  if (!row.away) return cn(color, "border border-current/40 bg-transparent");
  return color;
};

function Bar(props: { row: TTimeOffAway; days: TMonthDay[]; address: TAddress }) {
  const { row, days, address } = props;
  // hooks
  const { t } = useTranslation();
  const getLabel = useAwayLabel();
  const { formatDays } = useDays();
  // derived values
  const label = [getLabel(row), ...(row.state === "waiting" ? [t("time_off.states.waiting")] : [])].join(", ");
  const startsHalf = row.first_is_half && row.first_day === days[0]?.day;
  const endsHalf = row.last_is_half && row.last_day === days.at(-1)?.day;
  const half = `${50 / days.length}%`;
  const className = cn("flex h-7 min-w-0 items-center rounded-md px-1.5 text-caption-md-medium", getBarClassName(row));
  const style = { marginInlineStart: startsHalf ? half : undefined, marginInlineEnd: endsHalf ? half : undefined };
  const content = (
    <>
      {/* A day or two is too narrow for a word */}
      <span aria-hidden="true" className="truncate">
        {days.length > 2 ? label : ""}
      </span>
      <span className="sr-only">{`${label}, ${formatDays(row)}`}</span>
    </>
  );

  if (!row.request_id)
    return (
      <span title={`${label}, ${formatDays(row)}`} style={style} className={className}>
        {content}
      </span>
    );
  return (
    <Link
      href={address.getAddress({ request: row.request_id })}
      title={`${label}, ${formatDays(row)}`}
      style={style}
      className={cn(className, "outline-none hover:underline focus-visible:ring-2 focus-visible:ring-accent-strong")}
    >
      {content}
    </Link>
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
  const last = days.at(-1)?.day ?? now;
  const weekday = new Intl.DateTimeFormat(getIntlLocale(currentLocale), { weekday: "narrow" });
  const full = new Intl.DateTimeFormat(getIntlLocale(currentLocale), { dateStyle: "full" });

  return (
    <div className="overflow-x-auto rounded-lg border border-subtle">
      <table className="w-full min-w-180 table-fixed border-collapse">
        <caption className="sr-only">{caption}</caption>
        <thead>
          <tr className="border-b border-subtle">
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
              {getCells(days, rows, last).map((cell) => (
                <td
                  key={cell.days[0]?.day}
                  colSpan={cell.days.length}
                  className={cn("px-0.5", { "bg-layer-1": !cell.row && cell.days[0]?.isWeekend })}
                >
                  {cell.row && <Bar row={cell.row} days={cell.days} address={address} />}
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
      group.rows.filter((row) => row.first_day <= last && (row.last_day ?? last) >= first)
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
  const { t } = useTranslation();
  // derived values
  const month = formatMonth(first);
  const everyone = groupByPerson(data?.people ?? []);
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
        <div className="hidden md:block">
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
