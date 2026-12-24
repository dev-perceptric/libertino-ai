/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useState } from "react";
import Link from "next/link";
// plane imports
import { Button } from "@makeplane/propel/components/button";
import {
  Drawer,
  DrawerBody,
  DrawerClose,
  DrawerHeader,
  DrawerHeaderActions,
  DrawerHeaderContent,
  DrawerPanel,
  DrawerTitle,
} from "@makeplane/propel/components/drawer";
import { Icon } from "@makeplane/propel/components/icon";
import { IconButton } from "@makeplane/propel/components/icon-button";
import { SelectField } from "@makeplane/propel/components/select-field";
import { CloseOutline } from "@makeplane/propel/icons";
import { useTranslation } from "@plane/i18n";
import { EmptyStateCompact } from "@plane/blocks/empty-state";
import type { TNotPlanned, TPlan } from "@plane/types";
// components
import { useDay } from "@/components/budgets/helper";
import { PortalListLoader } from "@/components/client-portal/portal/load-states";
import { CountChip } from "@/components/common/count-chip";
import { LoadErrorRow } from "@/components/common/load-error-row";
import { useSpanName } from "@/components/reports/span-name";
import { useDuration } from "@/components/time-tracking/helper";
// hooks
import { useLeftToPlan } from "@/hooks/use-left-to-plan";
import { useMoneyAccess } from "@/hooks/use-money-access";

const ALL = "all";
const NO_FILTERS = {};

/** Opens what's sold and not planned, with how many budget lines that is. Not there without budgets. */
export function NotPlannedButton(props: { workspaceSlug: string; size?: "md" | "lg"; onClick: () => void }) {
  const { workspaceSlug, size = "md", onClick } = props;
  // hooks
  const { t } = useTranslation();
  const { data, canView } = useLeftToPlan(workspaceSlug, NO_FILTERS, 1);
  if (!canView) return null;

  return (
    <Button
      variant="secondary"
      size={size}
      stretch="auto"
      label={t("left_to_plan.list.title")}
      aria-label={
        data?.total
          ? `${t("left_to_plan.list.title")}: ${t("left_to_plan.list.count", { count: data.total })}`
          : undefined
      }
      icon={data?.total ? <CountChip count={data.total} /> : undefined}
      iconPosition="end"
      onClick={onClick}
    />
  );
}

type RowProps = {
  workspaceSlug: string;
  row: TNotPlanned;
  /** Undefined when the reader can't book on its project. */
  onBook: (() => void) | undefined;
};

function NotPlannedRow({ workspaceSlug, row, onBook }: RowProps) {
  // hooks
  const { t } = useTranslation();
  const formatDuration = useDuration();
  const formatDay = useDay();
  const getSpanName = useSpanName();
  // derived values
  const { line_name: name, budget_name: budget, client_name: client, project_name: project, first, last } = row;
  // What's on a placeholder still needs a person
  const minutes = Math.max(0, row.left_minutes) + row.placeholder_minutes;
  const until = () => {
    if (!last) return undefined;
    return first ? getSpanName(first, last) : t("left_to_plan.list.until", { date: formatDay(last) });
  };
  const about = [project && project !== budget && project, client, until()].filter(Boolean).join(" · ");

  return (
    <li className="flex items-start justify-between gap-3 py-3">
      <div className="flex min-w-0 flex-col gap-0.5">
        <p className="text-body-sm-medium break-words text-primary">
          {name}
          <span className="font-normal text-tertiary"> · </span>
          <Link
            href={`/${workspaceSlug}/budgets/${row.budget_id}/`}
            className="font-normal rounded-xs text-secondary outline-none hover:underline focus-visible:ring-2 focus-visible:ring-accent-strong"
          >
            {budget}
          </Link>
        </p>
        <p className="text-body-xs-regular break-words text-tertiary">{about}</p>
        {row.placeholder_minutes > 0 && (
          <p className="text-body-xs-regular break-words text-tertiary">
            {t("left_to_plan.list.on_placeholders", {
              hours: formatDuration(row.placeholder_minutes),
              names: row.placeholders.join(", "),
            })}
          </p>
        )}
        {row.has_hidden && <p className="text-body-xs-regular text-tertiary">{t("left_to_plan.bar.hidden")}</p>}
      </div>
      <div className="flex shrink-0 items-center gap-3">
        <span className="text-body-sm-medium text-primary tabular-nums">{formatDuration(minutes)}</span>
        {onBook && (
          <Button
            variant="secondary"
            size="md"
            stretch="auto"
            label={t("left_to_plan.list.book")}
            aria-label={t("left_to_plan.list.book_line", { name })}
            onClick={onBook}
          />
        )}
      </div>
    </li>
  );
}

type Props = {
  workspaceSlug: string;
  plan: TPlan;
  onBook: (row: TNotPlanned) => void;
  onClose: () => void;
};

function PanelContent(props: Omit<Props, "onClose">) {
  const { workspaceSlug, plan, onBook } = props;
  // states
  const [filters, setFilters] = useState<{ client?: string; project?: string }>({});
  const [pages, setPages] = useState(1);
  // hooks
  const { t } = useTranslation();
  const formatDuration = useDuration();
  const { seesSome } = useMoneyAccess(workspaceSlug);
  const { data, error, isValidating, mutate } = useLeftToPlan(workspaceSlug, filters, pages);
  // derived values
  const isFiltered = Boolean(filters.client || filters.project);

  const pick = (next: typeof filters) => {
    setFilters({ ...filters, ...next });
    setPages(1);
  };
  const canBook = ({ project_id: id }: TNotPlanned) =>
    id
      ? plan.projects.some((project) => project.id === id && project.can_book && project.is_open)
      : plan.can.book || plan.can.book_self;

  const renderFilter = (key: "client" | "project", all: string, options: { id: string; name: string }[]) =>
    options.length > 1 && (
      <SelectField
        size="md"
        width="fit"
        aria-label={t(key === "client" ? "planning.filter.clients" : "planning.filter.projects")}
        options={[{ value: ALL, label: all }, ...options.map(({ id, name }) => ({ value: id, label: name }))]}
        value={filters[key] ?? ALL}
        onValueChange={(value) => pick({ [key]: !value || value === ALL ? undefined : value })}
      />
    );

  const renderList = () => {
    if (!data)
      return error ? (
        <LoadErrorRow title={t("left_to_plan.list.failed")} onRetry={() => void mutate()} />
      ) : (
        <PortalListLoader />
      );
    if (!data.has_sold)
      return (
        <div className="flex flex-col items-center gap-3 py-6">
          <EmptyStateCompact assetKey="budget" title={t("left_to_plan.list.no_budgets")} />
          {seesSome && (
            <Button
              variant="secondary"
              size="md"
              stretch="auto"
              label={t("answers.action.make_budget")}
              nativeButton={false}
              render={<Link href={`/${workspaceSlug}/budgets/`} />}
            />
          )}
        </div>
      );
    if (!data.results.length)
      return (
        <p className="py-6 text-center text-body-sm-regular text-tertiary">
          {t(isFiltered ? "left_to_plan.list.empty_filter" : "left_to_plan.list.empty")}
        </p>
      );
    return (
      <>
        <p aria-live="polite" className="text-body-xs-medium text-secondary tabular-nums">
          {t("left_to_plan.list.total", { hours: formatDuration(data.total_minutes), count: data.total })}
        </p>
        <ul className="flex flex-col divide-y divide-subtle border-y border-subtle">
          {data.results.map((row) => (
            <NotPlannedRow
              key={`${row.line_id}_${row.first ?? ""}`}
              workspaceSlug={workspaceSlug}
              row={row}
              onBook={canBook(row) ? () => onBook(row) : undefined}
            />
          ))}
        </ul>
        {data.results.length < data.total && (
          <span className="self-center">
            <Button
              variant="secondary"
              size="md"
              stretch="auto"
              label={t("left_to_plan.list.show_more")}
              loading={isValidating}
              onClick={() => setPages(pages + 1)}
            />
          </span>
        )}
      </>
    );
  };

  return (
    <>
      <DrawerHeader>
        <DrawerHeaderContent>
          <DrawerTitle>{t("left_to_plan.list.title")}</DrawerTitle>
          <p className="text-body-xs-regular text-tertiary">{t("left_to_plan.list.about")}</p>
        </DrawerHeaderContent>
        <DrawerHeaderActions side="end">
          <DrawerClose
            render={
              <IconButton variant="ghost" size="md" aria-label={t("close")} icon={<Icon icon={CloseOutline} />} />
            }
          />
        </DrawerHeaderActions>
      </DrawerHeader>
      <DrawerBody tabIndex={0}>
        <div className="flex flex-col gap-3">
          <div className="flex flex-wrap gap-2 empty:hidden">
            {renderFilter("client", t("left_to_plan.list.all_clients"), plan.clients)}
            {renderFilter("project", t("left_to_plan.list.all_projects"), plan.projects)}
          </div>
          {renderList()}
        </div>
      </DrawerBody>
    </>
  );
}

/** Work that was sold and that nobody is booked for, next to the plan. */
export function NotPlannedPanel(props: Props & { isOpen: boolean }) {
  const { isOpen, onClose, ...rest } = props;

  return (
    <Drawer open={isOpen} modal={false} disablePointerDismissal onOpenChange={(open) => !open && onClose()}>
      <DrawerPanel variant="overlay" side="end" size="sm">
        {isOpen && <PanelContent {...rest} />}
      </DrawerPanel>
    </Drawer>
  );
}
