/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useState } from "react";
import { observer } from "mobx-react";
import useSWR from "swr";
// plane imports
import { Button } from "@makeplane/propel/components/button";
import { ComboboxField } from "@makeplane/propel/components/combobox-field";
import { Icon } from "@makeplane/propel/components/icon";
import { ChevronRightOutline } from "@makeplane/propel/icons";
import { EmptyStateDetailed } from "@plane/blocks/empty-state";
import { setToast } from "@plane/blocks/toast";
import { useTranslation } from "@plane/i18n";
import type { TMyBooking, TMyPlanDay } from "@plane/types";
import { addDays, cn, getWeekStart } from "@plane/utils";
// components
import { PortalListLoader, PortalLoadError } from "@/components/client-portal/portal/load-states";
import { PageHead } from "@/components/core/page-title";
import { showTimeError, today, useDuration } from "@/components/time-tracking/helper";
import { TimeFormDialog } from "@/components/time-tracking/time-form-dialog";
import { isUsedUp } from "@/components/time-tracking/used-up";
// hooks
import { useUserProfile } from "@/hooks/store/user";
import { useAppRouter } from "@/hooks/use-app-router";
import useDebounce from "@/hooks/use-debounce";
import { useMyPlan, useReloadPlan } from "@/hooks/use-planning";
import { useReloadTime, useWorkItemTime } from "@/hooks/use-time-tracking";
// services
import { ProjectService } from "@/services/project";
import { TimeTrackingService } from "@/services/time-tracking.service";
// local imports
import { DAYS_IN_WEEK, getProjectColor, MAYBE_LINE, usePlanText } from "./helper";

const projectService = new ProjectService();
const timeTrackingService = new TimeTrackingService();

const SEARCH_AFTER = 300;

type TProjectBooking = TMyBooking & { project: NonNullable<TMyBooking["project"]> };
type TLogging = { date: string; booking: TProjectBooking };
type TWorkItem = { id: string; label: string };

const hasProject = (booking: TMyBooking): booking is TProjectBooking => booking.project !== null;

/** What's planned and isn't logged yet. */
const getMissing = ({ minutes, logged_minutes: logged }: TMyBooking) => Math.max(0, minutes - (logged ?? 0));

const canBeLogged = (booking: TMyBooking): booking is TProjectBooking =>
  hasProject(booking) && booking.logged_minutes !== null && getMissing(booking) > 0;

/** Logs planned hours: on a work item someone picks, or when a line of the budget has a question about them. */
function LogPlannedDialog(props: {
  workspaceSlug: string;
  logging: TLogging | null;
  onClose: () => void;
  onSaved: () => void;
}) {
  const { workspaceSlug, logging, onClose, onSaved } = props;
  const project = logging?.booking.project;
  // states
  const [search, setSearch] = useState("");
  const [chosen, setChosen] = useState<TWorkItem | null>(null);
  const [error, setError] = useState<string | undefined>();
  // hooks
  const query = useDebounce(search, SEARCH_AFTER);
  const { t } = useTranslation();
  const { data: found } = useSWR(
    project ? `PLAN_WORK_ITEMS_${workspaceSlug}_${project.id}_${query}` : null,
    () =>
      projectService.projectIssuesSearch(workspaceSlug, project?.id ?? "", { search: query, workspace_search: false }),
    { keepPreviousData: true }
  );
  const picked = chosen ?? logging?.booking.work_item ?? null;
  const { data: workItemTime } = useWorkItemTime(workspaceSlug, project?.id ?? "", picked?.id ?? "");
  // derived values
  const results = (found ?? []).map((item) => ({
    id: item.id,
    label: `${item.project__identifier}-${item.sequence_id} ${item.name}`,
  }));

  const close = () => {
    setChosen(null);
    setSearch("");
    setError(undefined);
    onClose();
  };

  return (
    <TimeFormDialog
      isOpen={Boolean(logging)}
      title={t("time.form.log")}
      clientName={(picked && workItemTime?.client_name) || null}
      initial={{
        minutes: logging ? getMissing(logging.booking) : 0,
        date: logging?.date ?? today(),
        note: logging?.booking.note ?? "",
        is_billable: true,
      }}
      place={picked && project ? { workspaceSlug, projectId: project.id, issueId: picked.id } : undefined}
      onClose={close}
      onSave={async (payload) => {
        if (!picked || !project) {
          setError(t("time.form.work_item_required"));
          return false;
        }
        await timeTrackingService.logTime(workspaceSlug, project.id, picked.id, payload);
        onSaved();
        return true;
      }}
    >
      <ComboboxField<string, TWorkItem>
        size="lg"
        label={t("time.form.work_item")}
        placeholder={t("time.form.work_item_placeholder")}
        searchLabel={t("time.form.work_item_search")}
        empty={t("time.form.work_item_empty")}
        items={picked && !results.some(({ id }) => id === picked.id) ? [picked, ...results] : results}
        filteredItems={results}
        getItemValue={(item) => item.id}
        getItemLabel={(item) => item.label}
        onInputValueChange={(value, details) => {
          // Closing the list clears its search too, which must not start a new one
          if (details.reason === "input-change") setSearch(value);
        }}
        value={picked?.id ?? null}
        onValueChange={(id) => {
          setChosen(results.find((item) => item.id === id) ?? null);
          setError(undefined);
        }}
        error={error}
      />
    </TimeFormDialog>
  );
}

type DayProps = {
  day: TMyPlanDay;
  isToday: boolean;
  /** Of the booking that's being logged. */
  busy: string | null;
  canLog: boolean;
  onLog: (booking: TProjectBooking) => void;
};

/** One day: what to work on, or why there's nothing. */
function PlanDay(props: DayProps) {
  const { day, isToday, busy, canLog, onLog } = props;
  // hooks
  const { t } = useTranslation();
  const text = usePlanText();
  const formatDuration = useDuration();
  // derived values
  const { off, bookings } = day;

  return (
    <li className="grid gap-x-6 gap-y-2 py-3 sm:grid-cols-[11rem_1fr]">
      <h3
        aria-current={isToday ? "date" : undefined}
        className={cn("pt-1.5 text-body-xs-medium", isToday ? "text-accent-primary" : "text-secondary")}
      >
        {text.formatLongDay(day.date)}
      </h3>
      <div className="flex min-w-0 flex-col gap-2">
        {off && (
          <p className="rounded-md border border-dashed border-strong px-3 py-1.5 text-body-xs-regular text-secondary">
            {off.name ?? t("planning.day.time_off")}
            {day.room > 0 && `, ${formatDuration(off.minutes)}`}
          </p>
        )}
        {!off && !bookings.length && (
          <p className="pt-1.5 text-body-xs-regular text-tertiary">{t("planning.my.free_day")}</p>
        )}
        {bookings.map((booking) => {
          const missing = getMissing(booking);
          const name = booking.project?.name ?? t("planning.busy");
          return (
            <div
              key={booking.id}
              className={cn(
                "flex flex-wrap items-center gap-x-3 gap-y-2 rounded-md border-l-[3px] px-3 py-2",
                booking.project ? getProjectColor(booking.project.id) : "border-strong bg-layer-3 text-secondary",
                !booking.is_firm && MAYBE_LINE
              )}
            >
              <span className="w-14 shrink-0 text-body-xs-semibold tabular-nums">
                {formatDuration(booking.minutes)}
              </span>
              <span className="flex min-w-0 grow basis-40 flex-col">
                <span className="truncate text-body-xs-medium">
                  {name}
                  {!booking.is_firm && `, ${t("planning.maybe")}`}
                </span>
                {booking.work_item && (
                  <span className="text-caption-md-regular break-words">{booking.work_item.label}</span>
                )}
                {booking.note && <span className="text-caption-md-regular break-words">{booking.note}</span>}
              </span>
              {Boolean(booking.logged_minutes) && (
                <span className="text-caption-md-regular">
                  {t("planning.my.logged", { hours: formatDuration(booking.logged_minutes ?? 0) })}
                </span>
              )}
              {canLog && canBeLogged(booking) && (
                <Button
                  variant="secondary"
                  size="md"
                  stretch="auto"
                  label={t("planning.my.log", { hours: formatDuration(missing) })}
                  aria-label={t("planning.my.log_on", { hours: formatDuration(missing), name })}
                  loading={busy === `${day.date}-${booking.id}`}
                  onClick={() => onLog(booking)}
                />
              )}
            </div>
          );
        })}
      </div>
    </li>
  );
}

/** The reader's own work of this week and the next. Planned hours can be logged from here. */
export const MyPlan = observer(function MyPlan(props: { workspaceSlug: string }) {
  const { workspaceSlug } = props;
  // states
  const [isEarlierOpen, setIsEarlierOpen] = useState(false);
  const [logging, setLogging] = useState<TLogging | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  // router
  const router = useAppRouter();
  // store hooks
  const { data: userProfile } = useUserProfile();
  // hooks
  const { t } = useTranslation();
  const formatDuration = useDuration();
  const reloadPlan = useReloadPlan();
  const reloadTime = useReloadTime();
  const { data: plan, error, mutate } = useMyPlan(workspaceSlug, getWeekStart(today(), userProfile.start_of_the_week));

  if (error && !plan) return <PortalLoadError onRetry={() => void mutate()} />;
  if (!plan)
    return (
      <div className="px-page-x py-6">
        <PortalListLoader />
      </div>
    );

  const now = plan.today;
  const reload = () => {
    void reloadPlan();
    void reloadTime();
  };

  const handleLog = async (date: string, booking: TProjectBooking) => {
    const { work_item: workItem, project, note } = booking;
    if (!workItem) {
      setLogging({ date, booking });
      return;
    }
    const minutes = getMissing(booking);
    setBusy(`${date}-${booking.id}`);
    try {
      await timeTrackingService.logTime(workspaceSlug, project.id, workItem.id, {
        minutes,
        date,
        note,
        is_billable: true,
      });
      setToast({
        type: "success",
        title: t("planning.my.logged_on", { hours: formatDuration(minutes), work_item: workItem.label }),
        actionItems: [{ label: t("planning.my.open_time"), onClick: () => router.push(`/${workspaceSlug}/time/`) }],
      });
      reload();
    } catch (logError) {
      // The line can't take all of it, and the form asks what to do with the rest
      if (isUsedUp(logError)) setLogging({ date, booking });
      else showTimeError(t("time.form.not_saved"), logError, t("client_portal.common.try_again"));
    } finally {
      setBusy(null);
    }
  };

  // A weekend without anything on it isn't worth a line
  const days = plan.days.filter((day) => day.room || day.off || day.bookings.length);
  const next = addDays(plan.first, DAYS_IN_WEEK);
  const earlier = days.filter(({ date }) => date < now);
  const toLog = earlier.flatMap(({ bookings }) => bookings.filter(canBeLogged)).length;
  const isEmpty = plan.days.every(({ bookings }) => !bookings.length);

  const renderDays = (shown: readonly TMyPlanDay[]) => (
    <ul className="flex flex-col divide-y divide-subtle">
      {shown.map((day) => (
        <PlanDay
          key={day.date}
          day={day}
          isToday={day.date === now}
          busy={busy}
          canLog={day.date <= now}
          onLog={(booking) => void handleLog(day.date, booking)}
        />
      ))}
    </ul>
  );

  return (
    <div className="h-full overflow-y-auto">
      <PageHead title={t("planning.my.title")} />
      {isEmpty ? (
        <EmptyStateDetailed
          align="center"
          assetKey="worklog"
          title={t("planning.my.empty_title")}
          description={t("planning.my.empty")}
        />
      ) : (
        <div className="flex max-w-3xl flex-col gap-8 px-page-x py-6">
          <section className="flex flex-col gap-2">
            <h2 className="text-body-md-semibold text-primary">{t("planning.my.week_this")}</h2>
            {earlier.length > 0 && (
              <>
                <span className="-ml-2 self-start">
                  <Button
                    variant="ghost"
                    size="md"
                    stretch="auto"
                    icon={
                      <span className={cn("inline-flex transition-transform", isEarlierOpen && "rotate-90")}>
                        <Icon icon={ChevronRightOutline} />
                      </span>
                    }
                    label={
                      toLog
                        ? `${t("planning.my.earlier")}, ${t("planning.my.to_log", { count: toLog })}`
                        : t("planning.my.earlier")
                    }
                    aria-expanded={isEarlierOpen}
                    onClick={() => setIsEarlierOpen(!isEarlierOpen)}
                  />
                </span>
                {isEarlierOpen && renderDays(earlier)}
              </>
            )}
            {renderDays(days.filter(({ date }) => date >= now && date < next))}
          </section>
          <section className="flex flex-col gap-2">
            <h2 className="text-body-md-semibold text-primary">{t("planning.my.week_next")}</h2>
            {renderDays(days.filter(({ date }) => date >= next))}
          </section>
        </div>
      )}
      <LogPlannedDialog
        workspaceSlug={workspaceSlug}
        logging={logging}
        onClose={() => setLogging(null)}
        onSaved={reload}
      />
    </div>
  );
});
