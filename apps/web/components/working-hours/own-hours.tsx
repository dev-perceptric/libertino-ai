/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useState } from "react";
// plane imports
import { Button } from "@makeplane/propel/components/button";
import { setToast } from "@plane/blocks/toast";
import { useTranslation } from "@plane/i18n";
import type { TPersonHours, TWorkingHours } from "@plane/types";
// components
import { showErrorToast } from "@/components/client-portal/team/helper";
import { useDates } from "@/components/project-overview/helper";
// services
import { WorkingHoursService } from "@/services/working-hours.service";
// local imports
import { ComingHours } from "./coming-hours";
import { getNewCalendar } from "./helper";
import { HoursSummary } from "./hours-summary";

const workingHoursService = new WorkingHoursService();

type Props = {
  workspaceSlug: string;
  person: TPersonHours;
  calendars: TWorkingHours["calendars"];
  onSuggest: () => void;
  onChanged: () => Promise<unknown>;
};

/** What a member sees: their own week, the next free day, and a way to suggest other hours. */
export function OwnHours(props: Props) {
  const { workspaceSlug, person, calendars, onSuggest, onChanged } = props;
  // states
  const [isTakingBack, setIsTakingBack] = useState(false);
  // hooks
  const { t } = useTranslation();
  const { formatDate } = useDates();
  // derived values
  const { suggestion, next_holiday: holiday } = person;
  const newCalendar = suggestion && getNewCalendar(calendars, suggestion, person);

  const takeBack = async () => {
    if (!suggestion) return;
    setIsTakingBack(true);
    try {
      await workingHoursService.remove(workspaceSlug, suggestion.id);
      setToast({ type: "success", title: t("working_hours.suggestion.taken_back") });
    } catch (error) {
      showErrorToast(t("working_hours.form.not_saved"), error, t("client_portal.common.try_again"));
    } finally {
      await onChanged();
      setIsTakingBack(false);
    }
  };

  return (
    <>
      <section className="flex flex-col gap-4 rounded-lg border border-subtle p-4 md:flex-row md:items-start md:justify-between">
        <div className="flex min-w-0 flex-col gap-2">
          <h4 className="text-body-sm-semibold text-primary">{t("working_hours.own")}</h4>
          <HoursSummary hours={person} />
          <ComingHours changes={person.changes} calendars={calendars} />
          {holiday && (
            <p className="text-body-xs-regular text-secondary">
              {t(holiday.is_half_day ? "working_hours.next_half_day" : "working_hours.next_day_off", {
                date: formatDate(holiday.date),
                name: holiday.name,
              })}
            </p>
          )}
        </div>
        <span className="shrink-0">
          <Button
            variant="secondary"
            size="lg"
            stretch="auto"
            label={t("working_hours.suggestion.suggest")}
            onClick={onSuggest}
          />
        </span>
      </section>
      {suggestion && (
        <section className="flex flex-col gap-3 rounded-lg border border-subtle bg-layer-1 p-4 md:flex-row md:items-center md:justify-between">
          <div className="flex min-w-0 flex-col gap-1">
            <p className="text-body-xs-medium text-primary">
              {t("working_hours.suggestion.yours", { date: formatDate(suggestion.starts_on) })}
            </p>
            <HoursSummary hours={suggestion} />
            {newCalendar && (
              <span className="text-caption-md-regular break-words text-tertiary">
                {t("working_hours.holidays_of", { calendar: newCalendar })}
              </span>
            )}
          </div>
          <span className="shrink-0">
            <Button
              variant="secondary"
              size="lg"
              stretch="auto"
              label={t("working_hours.suggestion.take_back")}
              loading={isTakingBack}
              onClick={() => void takeBack()}
            />
          </span>
        </section>
      )}
    </>
  );
}
