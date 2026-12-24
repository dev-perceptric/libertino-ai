/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useState } from "react";
// plane imports
import { Button } from "@makeplane/propel/components/button";
import { Icon } from "@makeplane/propel/components/icon";
import { IconButton } from "@makeplane/propel/components/icon-button";
import { Menu, MenuContent, MenuItem, MenuTrigger } from "@makeplane/propel/components/menu";
import { Pill } from "@makeplane/propel/components/pill";
import { Popover, PopoverContent, PopoverTrigger } from "@makeplane/propel/components/popover";
import { SelectField } from "@makeplane/propel/components/select-field";
import { AddFilterOutline, CloseOutline } from "@makeplane/propel/icons";
import { useTranslation } from "@plane/i18n";
import type {
  TReportField,
  TReportFieldKind,
  TReportFilter,
  TReportFilterOp,
  TReportSource,
  TReportValues,
} from "@plane/types";
// local imports
import { isAboutNothing, isFilterComplete, MAX_FILTERS, useFieldLabel, useFilterText } from "../helper";
import { FilterValue } from "./filter-value";
import { useNextFocus } from "./use-next-focus";

const DAY_OPS: Partial<Record<TReportFilterOp, string>> = { more: "after", less: "before" };
const NUMBER_OPS: Partial<Record<TReportFilterOp, string>> = { more: "more_than", less: "less_than" };

const getOpWord = (op: TReportFilterOp, kind: TReportFieldKind) => (kind === "date" ? DAY_OPS : NUMBER_OPS)[op] ?? op;

type TChipProps = {
  field: TReportField;
  filter: TReportFilter;
  values: TReportValues;
  onChange: (filter: TReportFilter) => void;
  onRemove: () => void;
};

function FilterChip(props: TChipProps) {
  const { field, filter, values, onChange, onRemove } = props;
  const isComplete = isFilterComplete(filter);
  // states
  // A new filter starts open, to fill it in
  const [isOpen, setIsOpen] = useState(!isComplete);
  // hooks
  const { t } = useTranslation();
  const getFieldLabel = useFieldLabel();
  const getFilterText = useFilterText();
  // derived values
  const name = getFieldLabel(field.key);
  const text = isComplete ? getFilterText(filter, field.kind, values) : name;

  return (
    <span className="flex max-w-full items-center">
      <Popover
        open={isOpen}
        onOpenChange={(open) => {
          setIsOpen(open);
          // Nothing was picked, so there's nothing to filter by
          if (!open && !isComplete) onRemove();
        }}
      >
        <PopoverTrigger
          render={<Pill size="md" label={text} aria-label={t("reports.filter.change", { name: text })} title={text} />}
        />
        <PopoverContent variant="rich" side="bottom" align="start">
          <div className="flex w-72 max-w-full flex-col gap-3">
            <p className="text-body-sm-semibold text-primary">{name}</p>
            {field.ops.length > 1 && (
              <SelectField
                size="md"
                aria-label={t("reports.filter.how", { name })}
                options={field.ops.map((op) => ({
                  value: op,
                  label: t(`reports.filter.${getOpWord(op, field.kind)}`),
                }))}
                value={filter.op}
                onValueChange={(op) => op && onChange({ ...filter, op: op as TReportFilterOp })}
              />
            )}
            {!isAboutNothing(filter.op) && (
              <FilterValue
                field={field.key}
                kind={field.kind}
                value={filter.value}
                values={values}
                onChange={(value) => onChange({ ...filter, value })}
              />
            )}
          </div>
        </PopoverContent>
      </Popover>
      <IconButton
        variant="ghost"
        size="sm"
        aria-label={t("reports.filter.remove", { name: text })}
        icon={<Icon icon={CloseOutline} />}
        onClick={onRemove}
      />
    </span>
  );
}

type Props = {
  source: TReportSource;
  values: TReportValues;
  filters: TReportFilter[];
  onChange: (filters: TReportFilter[]) => void;
};

/** What a report is limited to. Each filter is a chip that opens to change it. */
export function FilterRow(props: Props) {
  const { source, values, filters, onChange } = props;
  // hooks
  const { t } = useTranslation();
  const getFieldLabel = useFieldLabel();
  const { box, focusNext } = useNextFocus<HTMLDivElement>();

  const replace = (place: number, ...next: TReportFilter[]) =>
    onChange([...filters.slice(0, place), ...next, ...filters.slice(place + 1)]);

  const handleRemove = (place: number) => {
    // The next filter, or the button that adds one
    focusNext((row) => {
      const next = row.children[place];
      return next?.matches("button") ? (next as HTMLElement) : next?.querySelector("button");
    });
    replace(place);
  };

  const handleAdd = ({ key, kind, ops }: TReportField) =>
    onChange([...filters, { field: key, op: ops[0], value: kind === "bool" ? true : null }]);

  return (
    <div
      ref={box}
      role="group"
      aria-label={t("reports.filter.label")}
      className="flex min-w-0 flex-wrap items-center gap-2"
    >
      {filters.map((filter, index) => {
        const field = source.filters.find(({ key }) => key === filter.field);
        return (
          field && (
            <FilterChip
              // Two filters can be about the same thing, so their place tells them apart
              // eslint-disable-next-line react/no-array-index-key
              key={`${filters.length}-${index}-${filter.field}`}
              field={field}
              filter={filter}
              values={values}
              onChange={(next) => replace(index, next)}
              onRemove={() => handleRemove(index)}
            />
          )
        );
      })}
      {filters.length < MAX_FILTERS && (
        <Menu>
          <MenuTrigger
            render={
              <Button
                variant="ghost"
                size="md"
                stretch="auto"
                icon={<Icon icon={AddFilterOutline} />}
                label={t("reports.filter.add")}
              />
            }
          />
          <MenuContent side="bottom" align="start">
            {source.filters.map((field) => (
              <MenuItem key={field.key} label={getFieldLabel(field.key)} onClick={() => handleAdd(field)} />
            ))}
          </MenuContent>
        </Menu>
      )}
    </div>
  );
}
