/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useMemo, useState } from "react";
import type { FormEvent } from "react";
// plane imports
import { Button } from "@makeplane/propel/components/button";
import { useFilter } from "@makeplane/propel/components/combobox";
import { ComboboxField } from "@makeplane/propel/components/combobox-field";
import {
  Dialog,
  DialogActions,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogHeading,
  DialogMain,
  DialogTitle,
} from "@makeplane/propel/components/dialog";
import { InputField } from "@makeplane/propel/components/input-field";
import { SelectField } from "@makeplane/propel/components/select-field";
import { setToast } from "@plane/blocks/toast";
import { useTranslation } from "@plane/i18n";
import type { THolidayCalendar } from "@plane/types";
// components
import { getErrorMessage } from "@/components/client-portal/team/helper";
import { getIntlLocale } from "@/components/time-tracking/helper";
// hooks
import { useHolidayCountries } from "@/hooks/use-working-hours";
// services
import { WorkingHoursService } from "@/services/working-hours.service";
// local imports
import { useCountryNames } from "./use-country-names";

const workingHoursService = new WorkingHoursService();

const WHOLE_COUNTRY = "all";

type TCountry = { code: string; name: string };

type Props = {
  workspaceSlug: string;
  /** The one to change. Without it, a new one is added. */
  calendar: THolidayCalendar | undefined;
  onClose: () => void;
  onSaved: () => Promise<unknown>;
};

/** Where the reader probably is, from the language of their browser: "de-AT" gives "AT". */
const getOwnCountry = () => new Intl.Locale(navigator.language).region ?? "";

function CalendarForm(props: Props) {
  const { workspaceSlug, calendar, onClose, onSaved } = props;
  // states
  const [pickedCountry, setPickedCountry] = useState<string | undefined>(calendar?.country);
  const [region, setRegion] = useState(calendar?.region ?? "");
  // Follows the country and region until someone types a name
  const [typedName, setTypedName] = useState<string | undefined>(calendar?.name);
  const [errors, setErrors] = useState<{ country?: string; name?: string; form?: string }>({});
  const [isSaving, setIsSaving] = useState(false);
  // hooks
  const { t, currentLocale } = useTranslation();
  const { contains } = useFilter();
  const getCountryName = useCountryNames();
  const { data: known, error: loadError } = useHolidayCountries(workspaceSlug, undefined);
  const countries = useMemo(() => {
    const items: TCountry[] = (known?.countries ?? []).map((code) => ({ code, name: getCountryName(code) }));
    items.sort((one, other) => one.name.localeCompare(other.name, getIntlLocale(currentLocale)));
    return items;
  }, [known, getCountryName, currentLocale]);
  // derived values
  const ownCountry = getOwnCountry();
  const country = pickedCountry ?? (known?.countries.includes(ownCountry) ? ownCountry : "");
  const { data: withRegions } = useHolidayCountries(workspaceSlug, country || undefined);
  const regions = country ? (withRegions?.regions ?? []) : [];
  const regionName = regions.find(({ code }) => code === region)?.name;
  const suggestedName = country ? [getCountryName(country), regionName].filter(Boolean).join(", ") : "";
  const name = typedName ?? suggestedName;

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const found = {
      country: country ? undefined : t("working_hours.holidays.country_required"),
      // Without a country there's no name yet, and picking one fills it in
      name: country && !name.trim() ? t("working_hours.holidays.name_required") : undefined,
    };
    setErrors(found);
    if (found.country || found.name) return;
    setIsSaving(true);
    try {
      const data = { name: name.trim(), country, region };
      if (calendar) await workingHoursService.updateCalendar(workspaceSlug, calendar.id, data);
      else await workingHoursService.addCalendar(workspaceSlug, data);
      await onSaved();
      setToast({
        type: "success",
        title: calendar ? t("working_hours.form.saved") : t("working_hours.holidays.added", { name: data.name }),
      });
      onClose();
    } catch (error) {
      setErrors({ form: getErrorMessage(error, t("client_portal.common.try_again")) });
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <form noValidate onSubmit={(e) => void handleSubmit(e)} className="flex min-h-0 flex-1 flex-col">
      <DialogMain>
        <DialogHeader>
          <DialogHeading>
            <DialogTitle>{t(calendar ? "working_hours.holidays.edit" : "working_hours.holidays.add")}</DialogTitle>
            {calendar && <DialogDescription>{t("working_hours.holidays.country_hint")}</DialogDescription>}
          </DialogHeading>
        </DialogHeader>
        <DialogBody tabIndex={0}>
          <div className="flex flex-col gap-5 pb-1">
            <ComboboxField<string, TCountry>
              size="lg"
              label={t("working_hours.holidays.country")}
              items={countries}
              value={country || null}
              onValueChange={(code) => {
                if (!code || code === country) return;
                setPickedCountry(code);
                setRegion("");
                // The old name says the old country
                if (calendar && typedName === calendar.name) setTypedName(undefined);
                setErrors({});
              }}
              getItemValue={(item) => item.code}
              getItemLabel={(item) => item.name}
              filter={(item, query) => contains(item.name, query)}
              empty={t("common.search.no_matches_found")}
              searchLabel={t("working_hours.holidays.find_country")}
              placeholder={t("working_hours.holidays.find_country")}
              error={errors.country ?? (loadError ? t("client_portal.common.try_again") : undefined)}
            />
            {regions.length > 0 && (
              <SelectField
                size="lg"
                label={t("working_hours.holidays.region")}
                options={[
                  { value: WHOLE_COUNTRY, label: t("working_hours.holidays.whole_country") },
                  ...regions.map((item) => ({ value: item.code, label: item.name })),
                ]}
                value={region || WHOLE_COUNTRY}
                onValueChange={(code) => {
                  setRegion(!code || code === WHOLE_COUNTRY ? "" : code);
                  if (calendar && typedName === calendar.name) setTypedName(undefined);
                }}
              />
            )}
            <InputField
              size="lg"
              orientation="vertical"
              name="name"
              autoComplete="off"
              maxLength={120}
              label={t("working_hours.holidays.name")}
              value={name}
              error={errors.name}
              onChange={(e) => {
                setTypedName(e.target.value);
                setErrors({ ...errors, name: undefined });
              }}
            />
            {errors.form && (
              <p role="alert" className="text-body-xs-regular text-danger-primary">
                {errors.form}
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
          label={t(calendar ? "client_portal.common.save" : "working_hours.holidays.add_action")}
          loading={isSaving}
        />
      </DialogActions>
    </form>
  );
}

/** Pick a country and, where the days differ, a region. The days fill in by themselves. */
export function CalendarDialog(props: Props & { isOpen: boolean }) {
  const { isOpen, ...formProps } = props;

  return (
    <Dialog
      open={isOpen}
      onOpenChange={(open) => {
        if (!open) formProps.onClose();
      }}
    >
      <DialogContent size="sm">
        <CalendarForm {...formProps} />
      </DialogContent>
    </Dialog>
  );
}
