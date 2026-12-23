/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

// plane imports
import { ComboboxField } from "@makeplane/propel/components/combobox-field";
import { Icon } from "@makeplane/propel/components/icon";
import { IconButton } from "@makeplane/propel/components/icon-button";
import { ArrowDownOutline, CloseOutline, TopArrowOutline } from "@makeplane/propel/icons";
import { useTranslation } from "@plane/i18n";
import type { TReportSource } from "@plane/types";
// local imports
import { MAX_COLUMNS, useFieldLabel } from "../helper";

type Props = {
  source: TReportSource;
  /** A split report has numbers only */
  isSplit: boolean;
  columns: string[];
  error?: string;
  onChange: (columns: string[]) => void;
};

/** Which columns the table has, and in what order. */
export function ColumnsField(props: Props) {
  const { source, isSplit, columns, error, onChange } = props;
  // hooks
  const { t } = useTranslation();
  const getFieldLabel = useFieldLabel();
  // derived values
  const items = source.columns.filter(({ is_number }) => is_number || !isSplit).map(({ key }) => key);

  const swap = (place: number, other: number) =>
    onChange(
      columns.map((column, index) => {
        if (index === place) return columns[other];
        return index === other ? columns[place] : column;
      })
    );

  const handlePick = (picked: string[]) => {
    // New ones come last, so the order someone made stays
    const next = [
      ...columns.filter((column) => picked.includes(column)),
      ...picked.filter((column) => !columns.includes(column)),
    ];
    if (next.length > 0) onChange(next.slice(0, MAX_COLUMNS));
  };

  return (
    <div className="flex flex-col gap-2">
      <ComboboxField
        // The list is another one once a report is split
        key={`${source.key}-${isSplit}`}
        multiple
        size="lg"
        label={t("reports.settings.columns")}
        items={items}
        itemToStringLabel={getFieldLabel}
        value={columns}
        onValueChange={handlePick}
        maxVisible={0}
        overflowLabel={(count) => t("reports.settings.columns_count", { count })}
        selectAllLabel={t("reports.filter.select_all")}
        searchLabel={t("reports.filter.search")}
        empty={t("reports.filter.no_match")}
        error={error}
      />
      <ol className="flex flex-col">
        {columns.map((column, index) => {
          const name = getFieldLabel(column);
          return (
            <li key={column} className="flex items-center gap-1 py-0.5">
              <span className="min-w-0 flex-1 truncate text-body-sm-regular text-secondary" title={name}>
                {name}
              </span>
              <IconButton
                variant="ghost"
                size="sm"
                aria-label={t("reports.settings.move_up", { name })}
                icon={<Icon icon={TopArrowOutline} />}
                disabled={index === 0}
                onClick={() => swap(index, index - 1)}
              />
              <IconButton
                variant="ghost"
                size="sm"
                aria-label={t("reports.settings.move_down", { name })}
                icon={<Icon icon={ArrowDownOutline} />}
                disabled={index === columns.length - 1}
                onClick={() => swap(index, index + 1)}
              />
              <IconButton
                variant="ghost"
                size="sm"
                aria-label={t("reports.settings.remove_column", { name })}
                icon={<Icon icon={CloseOutline} />}
                disabled={columns.length === 1}
                onClick={() => onChange(columns.filter((item) => item !== column))}
              />
            </li>
          );
        })}
      </ol>
    </div>
  );
}
