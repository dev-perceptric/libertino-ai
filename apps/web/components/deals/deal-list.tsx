/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import Link from "next/link";
// plane imports
import { Button } from "@makeplane/propel/components/button";
import { Icon } from "@makeplane/propel/components/icon";
import { SelectField } from "@makeplane/propel/components/select-field";
import { ArrowDownOutline, ArrowUpOutline } from "@makeplane/propel/icons";
import { useTranslation } from "@plane/i18n";
import type { TDeal, TDealSort, TDealSortField, TDealStage } from "@plane/types";
import { cn } from "@plane/utils";
// components
import type { DataTableColumn } from "@/components/common/data-table";
import { DataTable } from "@/components/common/data-table";
import { PersonLabel } from "@/components/common/person-label";
// local imports
import { LateText, NextStepText } from "./deal-facts";
import { useDealNames, useShortDay, useValueTexts } from "./helper";
import { MoveMenu, StageDot } from "./move-menu";
import { DEAL_SORTS } from "./use-deals-address";

const NEWEST = "newest";

/** The big ones and the ones that wait longest are what people look for first. */
const STARTS_DOWN: ReadonlySet<TDealSortField> = new Set(["value", "chance", "days"]);

const getFirstSort = (field: TDealSortField): TDealSort => (STARTS_DOWN.has(field) ? `-${field}` : field);

const getNextSort = (field: TDealSortField, sort: TDealSort | undefined): TDealSort => {
  if (sort === field) return `-${field}`;
  if (sort === `-${field}`) return field;
  return getFirstSort(field);
};

type Props = {
  workspaceSlug: string;
  deals: TDeal[];
  total: number;
  stages: readonly TDealStage[];
  sort: TDealSort | undefined;
  isNarrow: boolean;
  isLoadingMore: boolean;
  onSort: (sort: TDealSort | undefined) => void;
  onMove: (deal: TDeal, stage: TDealStage) => void;
  onShowMore: () => void;
};

/** The deals as rows, or as cards where there's no room for a table. */
export function DealList(props: Props) {
  const { workspaceSlug, deals, total, stages, sort, isNarrow, isLoadingMore, onSort, onMove, onShowMore } = props;
  // hooks
  const names = useDealNames();
  const valueTexts = useValueTexts();
  const formatDay = useShortDay();
  const { t } = useTranslation();

  const getStage = (deal: TDeal): TDealStage | undefined => stages.find(({ id }) => id === deal.stage_id);

  const renderStage = (deal: TDeal) => {
    const stage = getStage(deal);
    return (
      stage && (
        <span className="flex min-w-0 items-center gap-1">
          <StageDot color={stage.color} />
          <span className="truncate">{names.stage(stage)}</span>
        </span>
      )
    );
  };

  const renderMenu = (deal: TDeal) =>
    deal.can_edit &&
    deal.state === "open" && <MoveMenu deal={deal} stages={stages} onMove={(stage) => onMove(deal, stage)} />;

  const renderClose = ({ expected_close, is_late }: TDeal) =>
    expected_close && <LateText isLate={is_late}>{formatDay(expected_close)}</LateText>;

  const texts: Record<TDealSortField, (deal: TDeal) => React.ReactNode> = {
    name: (deal) => (
      <Link
        href={`/${workspaceSlug}/deals/${deal.id}/`}
        className="block max-w-56 min-w-40 truncate rounded-xs text-body-xs-medium text-primary outline-none hover:underline focus-visible:ring-2 focus-visible:ring-accent-strong"
      >
        {deal.name}
      </Link>
    ),
    client: ({ client }) => (
      <span className="block max-w-40 truncate" title={client.name}>
        {client.name}
      </span>
    ),
    value: (deal) => <span className="whitespace-nowrap tabular-nums">{valueTexts.short(deal) || "–"}</span>,
    chance: ({ chance }) => <span className="tabular-nums">{t("deals.chance.of", { chance })}</span>,
    owner: ({ owner }) => (owner ? <PersonLabel name={owner.name} avatarUrl={owner.avatar_url} /> : "–"),
    next_step: ({ next_step, state }) =>
      state === "open" ? (
        <span className="block w-44">
          <NextStepText step={next_step} />
        </span>
      ) : (
        "–"
      ),
    expected_close: (deal) => <span className="whitespace-nowrap">{renderClose(deal) || "–"}</span>,
    days: (deal) => (
      <span className="flex flex-col whitespace-nowrap">
        <span className="tabular-nums">{t("deals.days", { count: deal.days_in_stage })}</span>
        <span className="text-caption-md-regular text-tertiary">{renderStage(deal)}</span>
      </span>
    ),
  };

  const columns: DataTableColumn<TDeal>[] = [
    ...DEAL_SORTS.map((field): DataTableColumn<TDeal> => {
      const label = t(`deals.columns.${field}`);
      const isDown = sort === `-${field}`;
      const isSorted = isDown || sort === field;
      return {
        key: field,
        // Whose stage and menu it is stays in view
        pinned: field === "name" ? "start" : undefined,
        content: label,
        ariaSort: isSorted ? (isDown ? "descending" : "ascending") : "none",
        thRender: () => (
          <button
            type="button"
            onClick={() => onSort(getNextSort(field, sort))}
            className={cn(
              "-mx-1 flex items-center gap-1 rounded-xs px-1 whitespace-nowrap outline-none hover:text-primary focus-visible:ring-2 focus-visible:ring-accent-strong",
              isSorted && "text-primary"
            )}
          >
            {label}
            {isSorted && <Icon icon={isDown ? ArrowDownOutline : ArrowUpOutline} />}
          </button>
        ),
        tdRender: (deal) => <span className="text-body-xs-regular text-secondary">{texts[field](deal)}</span>,
      };
    }),
    {
      key: "menu",
      pinned: "end",
      content: "",
      thRender: () => <span className="sr-only">{t("deals.move.to")}</span>,
      tdRender: (deal) => renderMenu(deal) || null,
    },
  ];

  const renderCard = (deal: TDeal) => (
    <li
      key={deal.id}
      className="relative flex flex-col gap-2 p-4 has-[a:focus-visible]:ring-2 has-[a:focus-visible]:ring-accent-strong"
    >
      <div className="flex items-start justify-between gap-2">
        <div className="flex min-w-0 flex-col">
          <Link
            href={`/${workspaceSlug}/deals/${deal.id}/`}
            className="text-body-sm-medium break-words text-primary outline-none after:absolute after:inset-0"
          >
            {deal.name}
          </Link>
          <span className="truncate text-body-xs-regular text-tertiary">{deal.client.name}</span>
        </div>
        <span className="relative z-1 -mt-1 -mr-1 shrink-0">{renderMenu(deal)}</span>
      </div>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-body-xs-regular text-secondary">
        {renderStage(deal)}
        <span className="text-tertiary">{t("deals.days", { count: deal.days_in_stage })}</span>
      </div>
      {valueTexts.short(deal) && (
        <p className="text-body-xs-medium text-secondary tabular-nums">{valueTexts.short(deal)}</p>
      )}
      <div className="flex items-end justify-between gap-3 text-body-xs-regular text-secondary">
        {deal.state === "open" ? <NextStepText step={deal.next_step} /> : <span />}
        {deal.expected_close && (
          <span className="shrink-0 text-end">
            <span className="block text-caption-md-regular text-tertiary">{t("deals.closes")}</span>
            {renderClose(deal)}
          </span>
        )}
      </div>
    </li>
  );

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p role="status" className="text-body-xs-regular text-tertiary">
          {t("deals.count", { count: total })}
        </p>
        {isNarrow && (
          <SelectField
            variant="pill"
            size="md"
            aria-label={t("deals.sort.label")}
            options={[
              { value: NEWEST, label: t("deals.sort.newest") },
              ...DEAL_SORTS.map(getFirstSort).map((value) => ({
                value,
                label: t(`deals.sort.${value.replace("-", "")}`),
              })),
            ]}
            value={sort ?? NEWEST}
            onValueChange={(value) => onSort(!value || value === NEWEST ? undefined : (value as TDealSort))}
          />
        )}
      </div>
      {isNarrow ? (
        <ul className="flex flex-col divide-y divide-subtle rounded-lg border border-subtle bg-layer-2">
          {deals.map(renderCard)}
        </ul>
      ) : (
        <DataTable variant="spreadsheet" columns={columns} data={deals} keyExtractor={({ id }) => id} />
      )}
      {total > deals.length && (
        <span className="self-center">
          <Button
            variant="secondary"
            size="md"
            stretch="auto"
            label={t("time.report.show_more")}
            loading={isLoadingMore}
            onClick={onShowMore}
          />
        </span>
      )}
    </div>
  );
}
