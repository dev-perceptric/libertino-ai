/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useMemo } from "react";
import { observer } from "mobx-react";
import Link from "next/link";
// plane imports
import { AnchorButton } from "@makeplane/propel/components/anchor-button";
import { SelectField } from "@makeplane/propel/components/select-field";
import { Switch } from "@makeplane/propel/components/switch";
import { useTranslation } from "@plane/i18n";
import type { TTimeSettings, TTimeSettingsPayload } from "@plane/types";
// components
import { PortalListLoader, PortalLoadError } from "@/components/client-portal/portal/load-states";
import { SettingsControlItem } from "@/components/settings/control-item";
import { WorkspaceSettingsPageFrame } from "@/components/settings/workspace/page-frame";
import { getIntlLocale, showTimeError } from "@/components/time-tracking/helper";
// hooks
import { useTimeSettings } from "@/hooks/use-time-weeks";
// services
import { TimeWeeksService } from "@/services/time-weeks.service";

const timeWeeksService = new TimeWeeksService();

const DAYS_IN_WEEK = 7;
/** In the first four days of a week, a reminder is about the week before. The server counts the same. */
const DAYS_ABOUT_LAST_WEEK = 4;
/** The server looks every fifteen minutes whether a reminder is due. */
const MINUTES_BETWEEN_TIMES = 15;
const TIMES = Array.from(
  { length: (24 * 60) / MINUTES_BETWEEN_TIMES },
  (_, index): readonly [hour: number, minute: number] => {
    const minutes = index * MINUTES_BETWEEN_TIMES;
    return [Math.floor(minutes / 60), minutes % 60];
  }
);
/** Any Sunday, to name the days after it. */
const SUNDAY = new Date(2023, 0, 1);

/** The days of the week by the number the server gives them, in the reader's language. */
const useDayNames = () => {
  const { currentLocale } = useTranslation();
  return useMemo(() => {
    const format = new Intl.DateTimeFormat(getIntlLocale(currentLocale), { weekday: "long" });
    return Array.from({ length: DAYS_IN_WEEK }, (_, day) =>
      format.format(new Date(SUNDAY.getFullYear(), SUNDAY.getMonth(), SUNDAY.getDate() + day))
    );
  }, [currentLocale]);
};

type TFormProps = {
  workspaceSlug: string;
  settings: TTimeSettings;
  onSave: (change: TTimeSettingsPayload) => Promise<void>;
};

function SettingsForm(props: TFormProps) {
  const { workspaceSlug, settings, onSave } = props;
  const { week_starts_on, reminder_weekday, reminder_time, hours_are_set, approval_is_on } = settings;
  // hooks
  const { t, currentLocale } = useTranslation();
  const names = useDayNames();
  // derived values
  const options = names.map((label, day) => ({ value: String(day), label }));
  const clock = new Intl.DateTimeFormat(getIntlLocale(currentLocale), { timeStyle: "short" });
  const formatTime = (hour: number, minute: number) => clock.format(new Date(2023, 0, 1, hour, minute));
  const times = TIMES.map(([hour, minute]) => ({
    value: `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`,
    label: formatTime(hour, minute),
  }));
  const isReminding = hours_are_set && reminder_weekday !== null;

  const getReminderText = () => {
    if (!hours_are_set) return t("time_weeks.settings.no_hours");
    if (reminder_weekday === null) return t("time_weeks.settings.remind_about");
    const daysIn = (reminder_weekday - week_starts_on + DAYS_IN_WEEK) % DAYS_IN_WEEK;
    const [hour = 0, minute = 0] = reminder_time.split(":").map(Number);
    const when = {
      day: names[reminder_weekday],
      time: formatTime(hour, minute),
    };
    return `${t(
      daysIn < DAYS_ABOUT_LAST_WEEK ? "time_weeks.settings.last_week" : "time_weeks.settings.this_week",
      when
    )} ${t("time_weeks.settings.remind_about")}`;
  };

  return (
    <div className="flex flex-col divide-y divide-subtle border-y border-subtle">
      <SettingsControlItem
        title={t("time_weeks.settings.week_start")}
        description={t(
          settings.can_change_week_start
            ? "time_weeks.settings.week_start_about"
            : "time_weeks.settings.week_start_fixed"
        )}
        control={
          <SelectField
            size="md"
            width="fit"
            aria-label={t("time_weeks.settings.week_start")}
            options={options}
            value={String(week_starts_on)}
            disabled={!settings.can_change_week_start}
            onValueChange={(day) => day !== null && void onSave({ week_starts_on: Number(day) })}
          />
        }
      />
      <div className="flex flex-col">
        <SettingsControlItem
          title={t("time_weeks.settings.remind")}
          description={getReminderText()}
          control={
            <Switch
              size="sm"
              checked={isReminding}
              disabled={!hours_are_set}
              onCheckedChange={(isOn) => void onSave({ reminder_weekday: isOn ? week_starts_on : null })}
            />
          }
        />
        {!hours_are_set && (
          <span className="self-start pb-3">
            <AnchorButton
              variant="secondary"
              size="md"
              label={t("time_weeks.settings.add_hours")}
              render={<Link href={`/${workspaceSlug}/settings/working-hours/`} />}
            />
          </span>
        )}
        {isReminding && (
          <div className="flex flex-wrap items-end gap-3 pb-4">
            <SelectField
              size="md"
              width="fit"
              label={t("time_weeks.settings.day")}
              options={options}
              value={String(reminder_weekday)}
              onValueChange={(day) => day !== null && void onSave({ reminder_weekday: Number(day) })}
            />
            <SelectField
              size="md"
              width="fit"
              label={t("time_weeks.settings.time")}
              options={times}
              value={reminder_time}
              onValueChange={(time) => time !== null && void onSave({ reminder_time: time })}
            />
            <p className="pb-1.5 text-body-xs-regular text-tertiary">
              {t("time_weeks.settings.timezone", { timezone: settings.timezone.replaceAll("_", " ") })}
            </p>
          </div>
        )}
      </div>
      <SettingsControlItem
        title={t("time_weeks.settings.approval")}
        description={t(approval_is_on ? "time_weeks.settings.approval_on" : "time_weeks.settings.approval_off")}
        control={
          <AnchorButton
            variant="secondary"
            size="md"
            label={t("approvals.open_settings")}
            render={<Link href={`/${workspaceSlug}/settings/approvals/`} />}
          />
        }
      />
    </div>
  );
}

/** When weeks start, and when people hear about missing hours. */
export const TimeSettingsPage = observer(function TimeSettingsPage(props: { workspaceSlug: string }) {
  const { workspaceSlug } = props;
  // hooks
  const { data: settings, error, mutate } = useTimeSettings(workspaceSlug);
  const { t } = useTranslation();

  const save = async (change: TTimeSettingsPayload) => {
    if (!settings) return;
    // Shows right away. The answer, or a reload after an error, has the last word
    void mutate({ ...settings, ...change }, { revalidate: false });
    try {
      await mutate(await timeWeeksService.updateSettings(workspaceSlug, change), { revalidate: false });
    } catch (saveError) {
      showTimeError(t("time_weeks.settings.not_saved"), saveError, t("time_weeks.week.no_connection"));
      void mutate();
    }
  };

  const renderSettings = () => {
    if (settings) return <SettingsForm workspaceSlug={workspaceSlug} settings={settings} onSave={save} />;
    return error ? <PortalLoadError onRetry={() => void mutate()} /> : <PortalListLoader />;
  };

  return (
    <WorkspaceSettingsPageFrame settingsKey="time" description={t("time_weeks.settings.description")}>
      {renderSettings()}
    </WorkspaceSettingsPageFrame>
  );
});
