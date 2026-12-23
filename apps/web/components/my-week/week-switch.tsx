/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import type { Ref } from "react";
import { observer } from "mobx-react";
import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
// plane imports
import { AnchorButton } from "@makeplane/propel/components/anchor-button";
import { useFilter } from "@makeplane/propel/components/combobox";
import { ComboboxField } from "@makeplane/propel/components/combobox-field";
import { Icon } from "@makeplane/propel/components/icon";
import { IconButton } from "@makeplane/propel/components/icon-button";
import { ChevronLeftOutline, ChevronRightOutline } from "@makeplane/propel/icons";
import { useTranslation } from "@plane/i18n";
import type { TApprovalPerson, TTimeWeek } from "@plane/types";
// hooks
import { useUser } from "@/hooks/store/user";
import { useAppRouter } from "@/hooks/use-app-router";
import { useWeekPeople } from "@/hooks/use-time-weeks";
// local imports
import { addToDay, useWeekDates } from "./helper";

const DAYS_IN_WEEK = 7;

/** In the address, so a link opens the same week. */
export const WEEK_PARAM = "week";
export const PERSON_PARAM = "person";

const getId = (person: Pick<TApprovalPerson, "id">) => person.id;
const getName = (person: Pick<TApprovalPerson, "name">) => person.name;

type Props = {
  workspaceSlug: string;
  week: TTimeWeek;
  userId?: string;
  headingRef: Ref<HTMLHeadingElement>;
  /** Asks about cells that didn't save. False when someone stays. */
  canLeave: () => boolean;
};

/** The week that's shown, the ones before and after it, and whose it is. */
export const WeekSwitch = observer(function WeekSwitch(props: Props) {
  const { workspaceSlug, week, userId, headingRef, canLeave } = props;
  // router
  const router = useAppRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  // store hooks
  const { data: currentUser } = useUser();
  // hooks
  const { contains } = useFilter();
  const people = useWeekPeople(workspaceSlug);
  const { t } = useTranslation();
  const { formatRange } = useWeekDates();
  // derived values
  const isThisWeek = week.first_day <= week.today && week.today <= week.last_day;
  const own = { id: currentUser?.id ?? "", name: t("time_weeks.week.mine") };

  const getUrl = (param: string, value: string | undefined) => {
    const next = new URLSearchParams(searchParams);
    if (value) next.set(param, value);
    else next.delete(param);
    return next.size ? `${pathname}?${next}` : pathname;
  };
  const getWeekUrl = (weeks: number) => getUrl(WEEK_PARAM, addToDay(week.first_day, weeks * DAYS_IN_WEEK));

  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-3">
      <div className="flex items-center gap-1">
        <IconButton
          variant="ghost"
          size="md"
          nativeButton={false}
          aria-label={t("time_weeks.week.before")}
          icon={<Icon icon={ChevronLeftOutline} />}
          render={<Link href={getWeekUrl(-1)} />}
        />
        <h2
          ref={headingRef}
          tabIndex={-1}
          aria-live="polite"
          className="min-w-40 rounded-sm text-center text-body-md-semibold text-primary outline-none focus-visible:ring-2 focus-visible:ring-accent-strong"
        >
          {formatRange(week.first_day, week.last_day)}
        </h2>
        <IconButton
          variant="ghost"
          size="md"
          nativeButton={false}
          aria-label={t("time_weeks.week.after")}
          icon={<Icon icon={ChevronRightOutline} />}
          render={<Link href={getWeekUrl(1)} />}
        />
      </div>
      {!isThisWeek && (
        <AnchorButton
          variant="secondary"
          size="md"
          label={t("time.report.this_week")}
          render={<Link href={getUrl(WEEK_PARAM, undefined)} />}
        />
      )}
      {people.length > 0 && (
        <div className="w-72 max-w-full md:ml-auto">
          <ComboboxField<string, Pick<TApprovalPerson, "id" | "name">>
            size="lg"
            aria-label={t("time_weeks.week.whose")}
            searchLabel={t("time_weeks.work.find_person")}
            empty={t("common.search.no_matches_found")}
            items={[own, ...people]}
            getItemValue={getId}
            getItemLabel={getName}
            filter={(person, typed) => contains(person.name, typed)}
            value={userId ?? own.id}
            onValueChange={(id) => {
              if (id && id !== (userId ?? own.id) && canLeave())
                router.push(getUrl(PERSON_PARAM, id === own.id ? undefined : id));
            }}
          />
        </div>
      )}
    </div>
  );
});
