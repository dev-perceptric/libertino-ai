/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useMemo, useState } from "react";
import type { FormEvent } from "react";
// plane imports
import { Button } from "@makeplane/propel/components/button";
import { CheckboxGroupField, CheckboxGroupFieldOption } from "@makeplane/propel/components/checkbox-group-field";
import { DialogActions, DialogBody } from "@makeplane/propel/components/dialog";
import { SelectField } from "@makeplane/propel/components/select-field";
import { SwitchField } from "@makeplane/propel/components/switch-field";
import { setToast } from "@plane/blocks/toast";
import { useTranslation } from "@plane/i18n";
import type {
  TRepeatCopyKey,
  TRepeatDatesParams,
  TRepeatRule,
  TRepeatRulePayload,
  TRepeatSchedule,
  TRepeatUnit,
} from "@plane/types";
// components
import { parseDay, today, toPayloadDate } from "@/components/time-tracking/helper";
// services
import { RepeatingWorkService } from "@/services/repeating-work.service";
// local imports
import { LAST_DAY } from "./describe-rule";
import { NextDates } from "./next-dates";
import { DayField, NumberInput, RepeatFieldset, WeekdayToggles } from "./repeat-fields";
import type { TRuleError } from "./rule-errors";
import { useRuleErrors } from "./rule-errors";

const repeatingWorkService = new RepeatingWorkService();

const UNITS: readonly TRepeatUnit[] = ["day", "week", "month", "year"];
const COPIES: readonly TRepeatCopyKey[] = ["text", "people", "sub_items", "checklists", "files", "labels"];
const DUE_OPTIONS = ["none", "same_day", "later"] as const;
type TDue = (typeof DUE_OPTIONS)[number];

const MAX_EVERY = 99;
const MAX_DUE_DAYS = 365;
const USUAL_DUE_DAYS = 7;
/** Where the end date starts when someone wants one. */
const USUAL_YEARS = 1;

type TDraft = {
  every: number | null;
  unit: TRepeatUnit;
  /** Empty until someone picks: then the first date decides. */
  weekdays: number[] | undefined;
  monthDay: number | undefined;
  starts: string;
  due: TDue;
  dueDays: number | null;
  endsOn: string | null;
  copies: TRepeatCopyKey[];
  waits: boolean;
};

type TErrors = Partial<Record<keyof TRepeatRulePayload, string>>;

const daysAfter = (day: string, days: number): string => {
  const date = parseDay(day);
  return toPayloadDate(new Date(date.getFullYear(), date.getMonth(), date.getDate() + days));
};

const yearsAfter = (day: string, years: number): string => {
  const date = parseDay(day);
  return toPayloadDate(new Date(date.getFullYear() + years, date.getMonth(), date.getDate()));
};

/** Monday is 0. */
const getWeekday = (day: string): number => (parseDay(day).getDay() + 6) % 7;

const getDue = (dueAfter: number | null): TDue => {
  if (dueAfter === null) return "none";
  return dueAfter ? "later" : "same_day";
};

/** Where the date starts. One that passed already can't be picked anymore, so it shows today. */
const getFirstStart = (rule: TRepeatRule | undefined): string => {
  if (!rule?.next_date) return daysAfter(today(), 1);
  return rule.next_date < today() ? today() : rule.next_date;
};

const toDraft = (rule: TRepeatRule | undefined): TDraft => {
  if (!rule)
    return {
      every: 1,
      unit: "week",
      weekdays: undefined,
      monthDay: undefined,
      starts: getFirstStart(rule),
      due: "same_day",
      dueDays: USUAL_DUE_DAYS,
      endsOn: null,
      copies: [...COPIES],
      waits: false,
    };
  return {
    every: rule.every,
    unit: rule.unit,
    weekdays: rule.weekdays.length ? rule.weekdays : undefined,
    monthDay: (rule.unit === "month" && rule.month_day) || undefined,
    starts: getFirstStart(rule),
    due: getDue(rule.due_after),
    dueDays: rule.due_after || USUAL_DUE_DAYS,
    endsOn: rule.ends_on,
    copies: rule.copies,
    waits: rule.waits_for_last,
  };
};

/** Nobody picked another date, so the rule keeps its own. That can be one that passed while it waited. */
const keepsDate = (draft: TDraft, rule: TRepeatRule | undefined): rule is TRepeatRule =>
  Boolean(rule?.next_date) && draft.starts === getFirstStart(rule);

const toSchedule = (draft: TDraft, every: number, rule: TRepeatRule | undefined): TRepeatSchedule => {
  const startDay = parseDay(draft.starts).getDate();
  // A yearly rule from 29 February can have its next date on the 28th, and keeps the 29th
  const isSameYearly = keepsDate(draft, rule) && rule.unit === "year";
  const monthDays: Readonly<Record<TRepeatUnit, number | null>> = {
    day: null,
    week: null,
    month: draft.monthDay ?? startDay,
    year: isSameYearly ? rule.month_day : startDay,
  };
  return {
    unit: draft.unit,
    every,
    weekdays: draft.unit === "week" ? (draft.weekdays ?? [getWeekday(draft.starts)]) : [],
    month_day: monthDays[draft.unit],
  };
};

type Props = {
  workspaceSlug: string;
  projectId: string;
  issueId: string;
  /** The rule to change. Without one a new one is made. */
  rule: TRepeatRule | undefined;
  onClose: () => void;
  onSaved: () => void;
  /** Someone else may have made or stopped it meanwhile. */
  onFailed: () => void;
};

/** When a work item repeats, for how long, and what the copies get. */
export function RepeatForm(props: Props) {
  const { workspaceSlug, projectId, issueId, rule, onClose, onSaved, onFailed } = props;
  // states
  const [draft, setDraft] = useState(() => toDraft(rule));
  const [errors, setErrors] = useState<TErrors>({});
  const [isSubmitting, setIsSubmitting] = useState(false);
  // plane hooks
  const { t } = useTranslation();
  const getRuleError = useRuleErrors();
  // derived values
  const { every, unit, starts, due, dueDays, endsOn } = draft;

  const change = (changes: Partial<TDraft>, ...fixed: (keyof TErrors)[]): void => {
    setDraft((current) => ({ ...current, ...changes }));
    setErrors((current) =>
      Object.fromEntries(Object.entries(current).filter(([key]) => !fixed.some((f) => f === key)))
    );
  };

  const dates = useMemo((): TRepeatDatesParams | undefined => {
    if (!draft.every || !draft.starts || (draft.unit === "week" && draft.weekdays && !draft.weekdays.length))
      return undefined;
    return {
      ...toSchedule(draft, draft.every, rule),
      ...(rule ? { rule: rule.id } : {}),
      ...(keepsDate(draft, rule) ? {} : { next_date: draft.starts }),
      ends_on: draft.endsOn,
    };
  }, [draft, rule]);

  const getErrors = (): TErrors => ({
    ...(every ? {} : { every: t("repeating_work.form.every_range") }),
    ...(unit === "week" && draft.weekdays?.length === 0
      ? { weekdays: t("repeating_work.form.weekdays_required") }
      : {}),
    ...(due === "later" && !dueDays ? { due_after: t("repeating_work.form.due_range") } : {}),
  });

  const handleSubmit = async (e: FormEvent): Promise<void> => {
    e.preventDefault();
    // The dialog can be opened from inside another form
    e.stopPropagation();
    const found = getErrors();
    setErrors(found);
    if (Object.keys(found).length || !every) return;

    const dueAfter: Readonly<Record<TDue, number | null>> = { none: null, same_day: 0, later: dueDays };
    const payload: Omit<TRepeatRulePayload, "next_date"> = {
      ...toSchedule(draft, every, rule),
      ends_on: endsOn,
      waits_for_last: draft.waits,
      copies: draft.copies,
      due_after: dueAfter[due],
    };
    setIsSubmitting(true);
    try {
      if (rule)
        await repeatingWorkService.change(workspaceSlug, projectId, rule.id, {
          ...payload,
          ...(keepsDate(draft, rule) ? {} : { next_date: starts }),
        });
      else
        await repeatingWorkService.add(workspaceSlug, projectId, {
          ...payload,
          next_date: starts,
          work_item: issueId,
        });
      setToast({ type: "success", title: t(rule ? "repeating_work.form.changed" : "repeating_work.form.saved") });
      onClose();
      onSaved();
    } catch (error) {
      const { error: message, field } = (error ?? {}) as TRuleError;
      if (message && field) setErrors({ [field]: getRuleError(error) ?? message });
      else {
        setToast({
          type: "error",
          title: t("repeating_work.form.not_saved"),
          message: message ?? t("client_portal.common.try_again"),
        });
        onFailed();
      }
      setIsSubmitting(false);
    }
  };

  return (
    <form onSubmit={(e) => void handleSubmit(e)} noValidate className="flex min-h-0 flex-1 flex-col">
      <DialogBody tabIndex={0}>
        <div className="flex flex-col gap-5">
          <RepeatFieldset legend={t("repeating_work.form.every")} error={errors.every}>
            <div className="flex items-start gap-2">
              <NumberInput
                label={t("repeating_work.form.number")}
                max={MAX_EVERY}
                value={every}
                onChange={(value) => change({ every: value }, "every")}
              />
              <SelectField<TRepeatUnit>
                size="lg"
                width="fit"
                aria-label={t("repeating_work.form.unit")}
                options={UNITS.map((value) => ({
                  value,
                  label: t(`repeating_work.form.units.${value}`, { count: every ?? 1 }),
                }))}
                value={unit}
                onValueChange={(value) => value && change({ unit: value }, "weekdays", "month_day")}
              />
            </div>
          </RepeatFieldset>
          {unit === "week" && (
            <RepeatFieldset legend={t("repeating_work.form.weekdays")} error={errors.weekdays}>
              <WeekdayToggles
                value={draft.weekdays ?? [getWeekday(starts)]}
                onChange={(weekdays) => change({ weekdays }, "weekdays")}
              />
            </RepeatFieldset>
          )}
          {unit === "month" && (
            <SelectField<number>
              size="lg"
              label={t("repeating_work.form.month_day")}
              options={Array.from({ length: LAST_DAY }, (_, index) => ({
                value: index + 1,
                label: index + 1 === LAST_DAY ? t("repeating_work.form.last_day") : String(index + 1),
              }))}
              value={draft.monthDay ?? parseDay(starts).getDate()}
              onValueChange={(value) => value && change({ monthDay: value }, "month_day")}
              error={errors.month_day}
            />
          )}
          <RepeatFieldset
            legend={t(rule ? "repeating_work.form.next_from" : "repeating_work.form.starts")}
            error={errors.next_date}
          >
            <DayField
              value={starts}
              minDate={parseDay(today())}
              onChange={(day) => change({ starts: day }, "next_date", "ends_on")}
            />
          </RepeatFieldset>
          <RepeatFieldset legend={t("repeating_work.form.ends")} error={errors.ends_on}>
            <div className="flex flex-col gap-2">
              <SelectField<"never" | "on">
                size="lg"
                aria-label={t("repeating_work.form.ends")}
                options={[
                  { value: "never", label: t("repeating_work.form.ends_never") },
                  { value: "on", label: t("repeating_work.form.ends_on") },
                ]}
                value={endsOn ? "on" : "never"}
                onValueChange={(value) =>
                  change({ endsOn: value === "on" ? (endsOn ?? yearsAfter(starts, USUAL_YEARS)) : null }, "ends_on")
                }
              />
              {endsOn && (
                <fieldset className="min-w-0">
                  <legend className="sr-only">{t("repeating_work.form.ends_date")}</legend>
                  <DayField
                    value={endsOn}
                    minDate={parseDay(starts)}
                    onChange={(day) => change({ endsOn: day }, "ends_on")}
                  />
                </fieldset>
              )}
            </div>
          </RepeatFieldset>
          <NextDates workspaceSlug={workspaceSlug} projectId={projectId} params={dates} />
          <RepeatFieldset legend={t("repeating_work.form.due")} error={errors.due_after}>
            <div className="flex flex-col gap-2">
              <SelectField<TDue>
                size="lg"
                aria-label={t("repeating_work.form.due")}
                options={DUE_OPTIONS.map((value) => ({ value, label: t(`repeating_work.form.due_${value}`) }))}
                value={due}
                onValueChange={(value) => value && change({ due: value }, "due_after")}
              />
              {due === "later" && (
                <div className="flex items-center gap-2.5">
                  <NumberInput
                    label={t("repeating_work.form.due_days")}
                    max={MAX_DUE_DAYS}
                    value={dueDays}
                    onChange={(value) => change({ dueDays: value }, "due_after")}
                  />
                  <span aria-hidden className="text-body-xs-regular text-secondary">
                    {t("repeating_work.form.due_days")}
                  </span>
                </div>
              )}
            </div>
          </RepeatFieldset>
          <CheckboxGroupField
            size="lg"
            density="compact"
            name="copies"
            label={t("repeating_work.form.copies")}
            description={t("repeating_work.form.copies_description")}
            value={draft.copies}
            onValueChange={(values) => change({ copies: COPIES.filter((key) => values.includes(key)) })}
          >
            {COPIES.map((key) => (
              <CheckboxGroupFieldOption key={key} value={key} label={t(`repeating_work.copy.${key}`)} />
            ))}
          </CheckboxGroupField>
          <SwitchField
            size="lg"
            switchSize="sm"
            label={t("repeating_work.form.waits")}
            description={t("repeating_work.form.waits_description")}
            checked={draft.waits}
            onCheckedChange={(waits) => change({ waits })}
          />
        </div>
      </DialogBody>
      <DialogActions>
        <Button
          variant="secondary"
          size="md"
          stretch="auto"
          label={t("repeating_work.form.cancel")}
          onClick={onClose}
        />
        <Button
          type="submit"
          variant="primary"
          size="md"
          stretch="auto"
          label={t("repeating_work.form.save")}
          loading={isSubmitting}
        />
      </DialogActions>
    </form>
  );
}
