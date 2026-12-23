/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

// plane imports
import { Button } from "@makeplane/propel/components/button";
import { useTranslation } from "@plane/i18n";
import type { TPersonHours, TWorkingHours } from "@plane/types";
// components
import { PeopleList } from "@/components/common/people-list";
import { PersonLabel } from "@/components/common/person-label";
// local imports
import { ComingHours } from "./coming-hours";
import { getCalendar } from "./helper";
import { HoursSummary } from "./hours-summary";

type Props = {
  people: TPersonHours[];
  calendars: TWorkingHours["calendars"];
  onChange: (userId: string) => void;
};

/** Everyone's normal week and the holidays that count for them. */
export function HoursTable(props: Props) {
  const { people, calendars, onChange } = props;
  // hooks
  const { t } = useTranslation();

  return (
    <PeopleList people={people} searchLabel={t("working_hours.find")}>
      {(person) => {
        const calendar = calendars.length > 1 && getCalendar(calendars, person.calendar_id);
        return (
          <div className="flex flex-col gap-3 p-4 md:flex-row md:items-center">
            <div className="min-w-0 md:w-48 md:shrink-0">
              <PersonLabel name={person.name} avatarUrl={person.avatar_url} />
            </div>
            <div className="flex min-w-0 flex-1 flex-col gap-1">
              <HoursSummary hours={person} isMuted={!person.is_own} />
              {!person.is_own && (
                <span className="text-caption-md-regular text-tertiary">{t("working_hours.same")}</span>
              )}
              {calendar && (
                <span className="text-caption-md-regular break-words text-tertiary">
                  {t("working_hours.holidays_of", { calendar: calendar.name })}
                </span>
              )}
              <ComingHours changes={person.changes} calendars={calendars} />
            </div>
            <span className="shrink-0">
              <Button
                variant="secondary"
                size="lg"
                stretch="auto"
                label={t("working_hours.change")}
                aria-label={t("working_hours.change_person", { name: person.name })}
                onClick={() => onChange(person.user_id)}
              />
            </span>
          </div>
        );
      }}
    </PeopleList>
  );
}
