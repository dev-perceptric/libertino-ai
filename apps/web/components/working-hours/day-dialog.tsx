/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useState } from "react";
import type { FormEvent } from "react";
import { observer } from "mobx-react";
// plane imports
import { Button } from "@makeplane/propel/components/button";
import { CheckboxField } from "@makeplane/propel/components/checkbox-field";
import {
  Dialog,
  DialogActions,
  DialogBody,
  DialogContent,
  DialogHeader,
  DialogHeading,
  DialogMain,
  DialogTitle,
} from "@makeplane/propel/components/dialog";
import { InputField } from "@makeplane/propel/components/input-field";
import { CalendarOutline } from "@makeplane/propel/icons";
import { DateSelect } from "@plane/blocks/property-select";
import { useTranslation } from "@plane/i18n";
import type { THoliday, THolidayCalendar } from "@plane/types";
// components
import { getErrorMessage } from "@/components/client-portal/team/helper";
import { toPayloadDate } from "@/components/time-tracking/helper";
// hooks
import { useUserProfile } from "@/hooks/store/user";
// services
import { WorkingHoursService } from "@/services/working-hours.service";

const workingHoursService = new WorkingHoursService();

type Props = {
  workspaceSlug: string;
  calendar: THolidayCalendar;
  /** The year that's open. The day starts there. */
  year: number;
  onClose: () => void;
  onSaved: (day: THoliday) => Promise<void>;
};

const DayForm = observer(function DayForm(props: Props) {
  const { workspaceSlug, calendar, year, onClose, onSaved } = props;
  // derived values
  const now = new Date();
  // states
  const [day, setDay] = useState(year === now.getFullYear() ? now : new Date(year, 0, 1));
  const [name, setName] = useState("");
  const [isHalfDay, setIsHalfDay] = useState(false);
  const [nameError, setNameError] = useState<string | undefined>();
  const [error, setError] = useState<string | undefined>();
  const [isSaving, setIsSaving] = useState(false);
  // hooks
  const { data: userProfile } = useUserProfile();
  const { t } = useTranslation();

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!name.trim()) {
      setNameError(t("working_hours.holidays.day_name_required"));
      return;
    }
    setIsSaving(true);
    setError(undefined);
    try {
      const saved = await workingHoursService.addDay(workspaceSlug, calendar.id, {
        date: toPayloadDate(day),
        name: name.trim(),
        is_half_day: isHalfDay,
      });
      await onSaved(saved);
      onClose();
    } catch (saveError) {
      setError(getErrorMessage(saveError, t("client_portal.common.try_again")));
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <form noValidate onSubmit={(e) => void handleSubmit(e)} className="flex min-h-0 flex-1 flex-col">
      <DialogMain>
        <DialogHeader>
          <DialogHeading>
            <DialogTitle>{t("working_hours.holidays.add_day")}</DialogTitle>
          </DialogHeading>
        </DialogHeader>
        <DialogBody tabIndex={0}>
          <div className="flex flex-col gap-5 pb-1">
            <InputField
              size="lg"
              orientation="vertical"
              name="name"
              autoComplete="off"
              maxLength={120}
              label={t("working_hours.holidays.day_name")}
              value={name}
              error={nameError}
              onChange={(e) => {
                setName(e.target.value);
                setNameError(undefined);
              }}
            />
            <fieldset className="flex flex-col">
              <legend className="mb-1.5 text-body-sm-medium text-primary">{t("working_hours.holidays.day")}</legend>
              <DateSelect
                variant="select-md"
                className="w-full max-w-none"
                value={day}
                onChange={(picked) => picked && setDay(picked)}
                minDate={new Date(now.getFullYear(), 0, 1)}
                maxDate={new Date(now.getFullYear() + 1, 11, 31)}
                weekStartsOn={userProfile?.start_of_the_week}
                icon={<CalendarOutline />}
              />
            </fieldset>
            <CheckboxField
              size="lg"
              label={t("working_hours.holidays.half_day")}
              checked={isHalfDay}
              onCheckedChange={setIsHalfDay}
            />
            {error && (
              <p role="alert" className="text-body-xs-regular text-danger-primary">
                {error}
              </p>
            )}
          </div>
        </DialogBody>
      </DialogMain>
      <DialogActions>
        <Button
          variant="secondary"
          size="lg"
          stretch="auto"
          label={t("client_portal.common.cancel")}
          onClick={onClose}
        />
        <Button
          type="submit"
          variant="primary"
          size="lg"
          stretch="auto"
          label={t("working_hours.holidays.add_day")}
          loading={isSaving}
        />
      </DialogActions>
    </form>
  );
});

/** A free day of the company's own, such as 24 December. */
export function DayDialog(props: Props & { isOpen: boolean }) {
  const { isOpen, ...formProps } = props;

  return (
    <Dialog
      open={isOpen}
      onOpenChange={(open) => {
        if (!open) formProps.onClose();
      }}
    >
      <DialogContent size="sm">
        <DayForm {...formProps} />
      </DialogContent>
    </Dialog>
  );
}
