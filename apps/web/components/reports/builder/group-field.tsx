/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

// plane imports
import { Button } from "@makeplane/propel/components/button";
import { Icon } from "@makeplane/propel/components/icon";
import { IconButton } from "@makeplane/propel/components/icon-button";
import { SelectField } from "@makeplane/propel/components/select-field";
import { AddOutline, CloseOutline } from "@makeplane/propel/icons";
import { useTranslation } from "@plane/i18n";
import type { TReportSource } from "@plane/types";
// local imports
import { getGroups, MAX_GROUPS, useFieldLabel } from "../helper";
import { useNextFocus } from "./use-next-focus";

const NO_SPLIT = "";

type Props = {
  source: TReportSource;
  date: string;
  groups: string[];
  error?: string;
  onChange: (groups: string[]) => void;
};

/** What the rows are: clients, then their months, then who did the work. */
export function GroupField(props: Props) {
  const { source, date, groups, error, onChange } = props;
  // hooks
  const { t } = useTranslation();
  const getFieldLabel = useFieldLabel();
  const { box, focusNext } = useNextFocus<HTMLFieldSetElement>();
  // derived values
  const all = getGroups(source, date);
  const left = all.filter((group) => !groups.includes(group));

  if (all.length === 0) return null;

  const getOptions = (group: string) => [
    { value: NO_SPLIT, label: t("reports.settings.no_split") },
    ...all
      .filter((option) => option === group || left.includes(option))
      .map((option) => ({ value: option, label: getFieldLabel(option) })),
  ];

  const rows = groups.length > 0 ? groups : [NO_SPLIT];

  const focusSplit = (place: number) =>
    focusNext((fields) => fields.querySelectorAll<HTMLElement>("[data-split]")[place]?.querySelector("button"));

  const handleRemove = (place: number) => {
    focusSplit(Math.max(Math.min(place, groups.length - 2), 0));
    onChange(groups.filter((_, index) => index !== place));
  };

  return (
    <fieldset ref={box} className="flex min-w-0 flex-col gap-2">
      <legend className="mb-1.5 text-body-sm-medium text-primary">{t("reports.settings.split")}</legend>
      {rows.map((group, index) => (
        // It's the same select when its value changes, so the keyboard stays in it
        // eslint-disable-next-line react/no-array-index-key
        <div key={index} data-split className="flex items-center gap-1">
          {/* On its own a select is never narrower than the whole panel */}
          <div className="min-w-0 flex-1 [&_button]:min-w-0">
            <SelectField
              // A split that's taken elsewhere leaves the list
              key={groups.filter((item) => item !== group).join()}
              size="lg"
              aria-label={t("reports.settings.split_number", { number: index + 1 })}
              options={getOptions(group)}
              value={group}
              onValueChange={(value) =>
                value
                  ? onChange([...groups.slice(0, index), value, ...groups.slice(index + 1)])
                  : handleRemove(index)
              }
            />
          </div>
          {groups.length > 1 && (
            <IconButton
              variant="ghost"
              size="md"
              aria-label={t("reports.settings.remove_split", { name: getFieldLabel(group) })}
              icon={<Icon icon={CloseOutline} />}
              onClick={() => handleRemove(index)}
            />
          )}
        </div>
      ))}
      {error && (
        <p role="alert" className="text-caption-md-regular text-danger-primary">
          {error}
        </p>
      )}
      {groups.length > 0 && groups.length < MAX_GROUPS && left.length > 0 && (
        <span className="self-start">
          <Button
            variant="ghost"
            size="md"
            stretch="auto"
            icon={<Icon icon={AddOutline} />}
            label={t("reports.settings.add_split")}
            onClick={() => {
              focusSplit(groups.length);
              onChange([...groups, left[0]]);
            }}
          />
        </span>
      )}
    </fieldset>
  );
}
