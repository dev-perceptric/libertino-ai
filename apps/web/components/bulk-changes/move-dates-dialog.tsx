/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import type { ReactNode } from "react";
import { useState } from "react";
import { observer } from "mobx-react";
// plane imports
import { InputField } from "@makeplane/propel/components/input-field";
import { RadioGroupField, RadioGroupFieldOption } from "@makeplane/propel/components/radio-group-field";
import { Tab, Tabs, TabsList } from "@makeplane/propel/components/tabs";
import { useTranslation } from "@plane/i18n";
import type { TBulkChangeInput, TMovedDates, TMoveDatesPart } from "@plane/types";
import { renderFormattedDate } from "@plane/utils";
// hooks
import useDebounce from "@/hooks/use-debounce";
// local imports
import type { TBulkDialogFrameProps, TBulkDialogProps } from "./dialog";
import { BulkDialog, BulkDialogForm, useBulkSubmit } from "./dialog";
import { PreviewError, PreviewLoader, useBulkPreview } from "./preview";
import { SkippedList } from "./skipped-list";

const UNITS = ["days", "weeks"] as const;
const DIRECTIONS = ["later", "earlier"] as const;
const PARTS = ["both", "due"] as const satisfies readonly TMoveDatesPart[];

const DAYS_IN_A_WEEK = 7;
/** Ten years, the most the server takes. */
const MAX_DAYS = 3650;
const TYPING_PAUSE = 300;

type TChoiceProps<T extends string> = {
  label: string;
  options: readonly T[];
  value: T;
  onChange: (value: T) => void;
};

/** Two short words next to each other. */
function Choice<T extends string>(props: TChoiceProps<T>) {
  const { label, options, value, onChange } = props;
  // plane hooks
  const { t } = useTranslation();

  return (
    <div className="w-fit max-w-full">
      <Tabs variant="contained" stretch="auto" value={value} onValueChange={(picked) => onChange(picked as T)}>
        <TabsList aria-label={label}>
          {options.map((option) => (
            <Tab key={option} value={option} label={t(`bulk_changes.dates.${option}`)} />
          ))}
        </TabsList>
      </Tabs>
    </div>
  );
}

const formatRange = (start: string | null, due: string | null): string =>
  [start, due]
    .filter((day) => !!day)
    .map((day) => renderFormattedDate(day))
    .join(" – ");

/** The old and the new dates. On a phone they stand below the name. */
function MovedDates(props: { items: TMovedDates[]; total: number }) {
  const { items, total } = props;
  // plane hooks
  const { t } = useTranslation();

  return (
    <div className="flex flex-col gap-2">
      <table className="block w-full text-body-xs-regular sm:table">
        <thead className="sr-only sm:not-sr-only sm:table-header-group">
          <tr className="text-left text-tertiary">
            <th className="py-1.5 pr-3 font-regular">{t("bulk_changes.dates.work_item")}</th>
            <th className="py-1.5 pr-3 font-regular">{t("bulk_changes.dates.old")}</th>
            <th className="py-1.5 font-regular">{t("bulk_changes.dates.new")}</th>
          </tr>
        </thead>
        <tbody className="block sm:table-row-group">
          {items.map((item) => (
            <tr
              key={item.id}
              className="flex flex-wrap items-baseline gap-x-2 border-t border-subtle py-2 max-sm:first:border-t-0 max-sm:first:pt-0 sm:table-row sm:py-0"
            >
              <td className="w-full min-w-0 break-words text-primary sm:w-auto sm:py-2 sm:pr-3">
                <span className="mr-2 text-tertiary">{item.key}</span>
                {item.name}
              </td>
              <td className="text-tertiary tabular-nums sm:py-2 sm:pr-3 sm:whitespace-nowrap">
                {formatRange(item.start_date, item.target_date)}
              </td>
              <td className="font-medium text-primary tabular-nums sm:py-2 sm:whitespace-nowrap">
                <span aria-hidden className="mr-2 text-tertiary sm:hidden">
                  →
                </span>
                {formatRange(item.new_start_date, item.new_target_date)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {total > items.length && (
        <p className="text-body-xs-regular text-tertiary">
          {t("bulk_changes.dates.more", { count: total - items.length })}
        </p>
      )}
    </div>
  );
}

const MoveDatesForm = observer(function MoveDatesForm(props: TBulkDialogProps) {
  const { workspaceSlug, issueIds, onClose } = props;
  // states
  const [number, setNumber] = useState("1");
  const [unit, setUnit] = useState<(typeof UNITS)[number]>("weeks");
  const [direction, setDirection] = useState<(typeof DIRECTIONS)[number]>("later");
  const [part, setPart] = useState<TMoveDatesPart>("both");
  // hooks
  const { t } = useTranslation();
  const typed = useDebounce(number, TYPING_PAUSE);
  const { isSubmitting, error: submitError, clearError, submit } = useBulkSubmit(props);
  // derived values
  const unitDays = unit === "weeks" ? DAYS_IN_A_WEEK : 1;
  const maxNumber = Math.floor(MAX_DAYS / unitDays);
  const isValid = (value: string): boolean => {
    const parsed = Number(value);
    return Number.isInteger(parsed) && parsed >= 1 && parsed <= maxNumber;
  };
  const toInput = (value: string): TBulkChangeInput => ({
    kind: "move_dates",
    days: Number(value) * unitDays * (direction === "later" ? 1 : -1),
    part,
  });
  const { preview, error, isLoading, retry } = useBulkPreview(
    workspaceSlug,
    issueIds,
    isValid(typed) ? toInput(typed) : undefined
  );
  const isCurrent = isValid(number) && typed === number && !isLoading;
  const willChange = isCurrent ? (preview?.will_change ?? 0) : 0;
  const hasNoDates = !!preview && !preview.will_change && preview.skipped.every(({ reason }) => reason === "no_dates");

  const pick =
    <T,>(set: (value: T) => void) =>
    (value: T): void => {
      clearError();
      set(value);
    };

  let result: ReactNode = null;
  if (error) result = <PreviewError title={t("bulk_changes.dates.load_failed")} error={error} onRetry={retry} />;
  else if (isLoading) result = <PreviewLoader />;
  else if (hasNoDates) result = <p className="text-body-sm-regular text-secondary">{t("bulk_changes.dates.none")}</p>;
  else if (preview)
    result = (
      <>
        {preview.will_change ? (
          <MovedDates items={preview.items ?? []} total={preview.will_change} />
        ) : (
          <p className="text-body-sm-regular text-secondary">{t("bulk_changes.dates.nothing")}</p>
        )}
        {preview.skipped.length > 0 && (
          <div className="flex flex-col gap-2">
            <h3 className="text-body-sm-medium text-primary">
              {t("bulk_changes.skipped.title", { count: preview.total - preview.will_change })}
            </h3>
            <SkippedList skipped={preview.skipped} />
          </div>
        )}
      </>
    );

  return (
    <BulkDialogForm
      title={t("bulk_changes.dates.title", { count: issueIds.length })}
      submitLabel={
        willChange ? t("bulk_changes.dates.submit", { count: willChange }) : t("bulk_changes.bar.move_dates")
      }
      canSubmit={willChange > 0}
      isSubmitting={isSubmitting}
      error={submitError}
      onSubmit={() => void submit(toInput(number))}
      onClose={onClose}
    >
      <fieldset className="flex flex-col gap-1.5">
        <legend className="mb-1.5 text-body-sm-medium text-primary">{t("bulk_changes.dates.how_far")}</legend>
        <div className="flex flex-wrap items-center gap-2">
          <div className="w-20">
            <InputField
              size="lg"
              orientation="vertical"
              name="number"
              inputMode="numeric"
              autoComplete="off"
              aria-label={t("bulk_changes.dates.number")}
              aria-invalid={!isValid(number)}
              value={number}
              onChange={(e) => pick(setNumber)(e.target.value)}
            />
          </div>
          <Choice label={t("bulk_changes.dates.unit")} options={UNITS} value={unit} onChange={pick(setUnit)} />
          <Choice
            label={t("bulk_changes.dates.direction")}
            options={DIRECTIONS}
            value={direction}
            onChange={pick(setDirection)}
          />
        </div>
        {!isValid(number) && (
          <p role="alert" className="text-caption-md-regular text-danger-primary">
            {t("bulk_changes.dates.invalid", { max: maxNumber })}
          </p>
        )}
      </fieldset>
      <RadioGroupField<TMoveDatesPart>
        size="md"
        density="comfortable"
        name="part"
        label={t("bulk_changes.dates.which")}
        value={part}
        onValueChange={pick(setPart)}
      >
        {PARTS.map((option) => (
          <RadioGroupFieldOption key={option} value={option} label={t(`bulk_changes.dates.${option}`)} />
        ))}
      </RadioGroupField>
      {isValid(number) && (
        <section
          aria-label={t("bulk_changes.dates.preview")}
          aria-busy={isLoading}
          className="flex flex-col gap-4 border-t border-subtle pt-4"
        >
          {result}
        </section>
      )}
    </BulkDialogForm>
  );
});

/** Moves the dates of many work items by the same number of days. */
export function MoveDatesDialog(props: TBulkDialogFrameProps) {
  const { isOpen, onClosed, ...formProps } = props;

  return (
    <BulkDialog isOpen={isOpen} onClose={formProps.onClose} onClosed={onClosed}>
      <MoveDatesForm {...formProps} />
    </BulkDialog>
  );
}
