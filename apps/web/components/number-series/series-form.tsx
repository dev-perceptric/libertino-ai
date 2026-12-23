/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useState } from "react";
import type { FormEvent } from "react";
// plane imports
import { Button } from "@makeplane/propel/components/button";
import { Collapsible } from "@makeplane/propel/components/collapsible";
import { InputField } from "@makeplane/propel/components/input-field";
import { SwitchField } from "@makeplane/propel/components/switch-field";
import { ConfirmDialog } from "@plane/blocks/dialog";
import { setToast } from "@plane/blocks/toast";
import { useTranslation } from "@plane/i18n";
import type { TNumberSeries, TNumberSeriesValues } from "@plane/types";
// components
import { getErrorMessage } from "@/components/client-portal/team/helper";
import { RecordActivityList } from "@/components/record-activity/record-activity-list";
// hooks
import { useReloadHistory } from "@/hooks/use-record-activity";
// services
import { NumberSeriesService } from "@/services/number-series.service";

const numberSeriesService = new NumberSeriesService();

const RECORD_TYPE = "number_series";
const FIELDS = ["prefix", "next_number", "has_year", "restarts_yearly"] as const;
const DIGITS = 4;

// One to eight capital letters and digits: "INV" and "RE26" match, "" and "RE-26" don't
// https://regex101.com/?flavor=javascript&regex=%5E%5BA-Z0-9%5D%7B1%2C8%7D%24&flags=gm&testString=INV%0ARE26%0ARE-26
const PREFIX = /^[A-Z0-9]{1,8}$/;
// A whole number from 1 up: "42" matches, "0", "4.2" and "-1" don't
// https://regex101.com/?flavor=javascript&regex=%5E%5B1-9%5D%5Cd*%24&flags=gm&testString=42%0A0%0A4.2%0A-1
const WHOLE_NUMBER = /^[1-9]\d*$/;

/** The same as on the server, so the example can follow what's being typed. */
const getExample = (values: Pick<TNumberSeriesValues, "prefix" | "has_year">, nextNumber: string, year: number) =>
  [values.prefix, ...(values.has_year ? [year] : []), nextNumber.padStart(DIGITS, "0")].join("-");

type Props = {
  workspaceSlug: string;
  year: number;
  series: TNumberSeries;
  onSaved: (series: TNumberSeries[]) => void;
};

type TErrors = { prefix?: string; nextNumber?: string; form?: string };

/** The numbers of one kind of document, with an example that follows what's typed. */
export function SeriesForm(props: Props) {
  const { workspaceSlug, year, series, onSaved } = props;
  // states
  const [prefix, setPrefix] = useState(series.prefix);
  const [nextNumber, setNextNumber] = useState(String(series.next_number));
  const [hasYear, setHasYear] = useState(series.has_year);
  const [restartsYearly, setRestartsYearly] = useState(series.restarts_yearly);
  const [errors, setErrors] = useState<TErrors>({});
  const [isSaving, setIsSaving] = useState(false);
  const [isSkipping, setIsSkipping] = useState(false);
  // hooks
  const reloadHistory = useReloadHistory(workspaceSlug, RECORD_TYPE, series.id);
  const { t } = useTranslation();
  // derived values
  const name = t(`number_series.names.${series.series}`);
  const values: TNumberSeriesValues = {
    prefix: prefix.trim().toUpperCase(),
    next_number: Number(nextNumber.trim()),
    has_year: hasYear,
    restarts_yearly: hasYear && restartsYearly,
  };
  // Only what changed is sent, because a new invoice can raise the number while this is open
  const changedFields = FIELDS.filter((field) => values[field] !== series[field]);

  const save = async () => {
    setIsSaving(true);
    try {
      const changes: Partial<TNumberSeriesValues> = Object.fromEntries(
        changedFields.map((field) => [field, values[field]])
      );
      const saved = await numberSeriesService.update(workspaceSlug, year, series.series, changes);
      onSaved(saved);
      setPrefix(values.prefix);
      setNextNumber(String(saved.find((row) => row.id === series.id)?.next_number ?? values.next_number));
      setErrors({});
      setToast({ type: "success", title: t("number_series.saved"), message: name });
      void reloadHistory();
    } catch (error) {
      setErrors({ form: getErrorMessage(error, t("client_portal.common.try_again")) });
    } finally {
      setIsSaving(false);
      setIsSkipping(false);
    }
  };

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    const found: TErrors = {
      prefix: PREFIX.test(values.prefix) ? undefined : t("number_series.wrong_prefix"),
      nextNumber: WHOLE_NUMBER.test(nextNumber.trim()) ? undefined : t("number_series.wrong_number"),
    };
    if (!found.nextNumber && values.next_number < series.next_number)
      found.nextNumber = t("number_series.too_low", { number: series.next_number });
    setErrors(found);
    if (found.prefix || found.nextNumber) return;
    if (values.next_number > series.next_number) setIsSkipping(true);
    else void save();
  };

  return (
    <section className="flex flex-col gap-4 rounded-lg border border-subtle p-4" aria-label={name}>
      <form noValidate onSubmit={handleSubmit} className="flex flex-col gap-4">
        <div className="flex flex-col gap-1">
          <h4 className="text-body-sm-semibold text-primary">{name}</h4>
          <p className="text-body-xs-regular text-tertiary">
            {t("number_series.next")}{" "}
            <output className="text-body-xs-medium break-all text-primary tabular-nums">
              {getExample(values, nextNumber.trim(), year)}
            </output>
          </p>
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <InputField
            size="lg"
            orientation="vertical"
            name="prefix"
            autoComplete="off"
            autoCapitalize="characters"
            maxLength={8}
            label={t("number_series.prefix")}
            value={prefix}
            error={errors.prefix}
            onChange={(e) => {
              setPrefix(e.target.value);
              setErrors({ ...errors, prefix: undefined, form: undefined });
            }}
          />
          <InputField
            size="lg"
            orientation="vertical"
            name="next_number"
            inputMode="numeric"
            autoComplete="off"
            maxLength={9}
            label={t("number_series.next_number")}
            value={nextNumber}
            error={errors.nextNumber}
            onChange={(e) => {
              setNextNumber(e.target.value);
              setErrors({ ...errors, nextNumber: undefined, form: undefined });
            }}
          />
        </div>
        <SwitchField
          size="lg"
          switchSize="sm"
          label={t("number_series.has_year")}
          checked={hasYear}
          onCheckedChange={setHasYear}
        />
        <SwitchField
          size="lg"
          switchSize="sm"
          label={t("number_series.restarts_yearly")}
          description={hasYear ? undefined : t("number_series.year_first")}
          checked={values.restarts_yearly}
          disabled={!hasYear}
          onCheckedChange={setRestartsYearly}
        />
        {errors.form && (
          <p role="alert" className="text-body-xs-regular text-danger-primary">
            {errors.form}
          </p>
        )}
        <div>
          <Button
            type="submit"
            variant="primary"
            size="lg"
            stretch="auto"
            label={t("client_portal.common.save")}
            loading={isSaving}
            disabled={changedFields.length === 0}
          />
        </div>
      </form>
      <div className="border-t border-subtle pt-3">
        <Collapsible trigger={t("record_activity.title")}>
          <RecordActivityList
            workspaceSlug={workspaceSlug}
            recordType={RECORD_TYPE}
            recordId={series.id}
            fieldLabel={(field) => {
              const known = FIELDS.find((name_) => name_ === field);
              return known ? t(`number_series.${known}`) : field;
            }}
          />
        </Collapsible>
      </div>
      <ConfirmDialog
        isOpen={isSkipping}
        variant="primary"
        title={t("number_series.skip.title", { number: values.next_number })}
        content={t("number_series.skip.description")}
        primaryButtonText={{ loading: t("number_series.skip.action"), default: t("number_series.skip.action") }}
        secondaryButtonText={t("client_portal.common.cancel")}
        isSubmitting={isSaving}
        handleClose={() => setIsSkipping(false)}
        handleSubmit={save}
      />
    </section>
  );
}
