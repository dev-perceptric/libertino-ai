/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useEffect, useRef, useState } from "react";
import { uniqBy } from "lodash-es";
import { observer } from "mobx-react";
import { useSearchParams } from "next/navigation";
// plane imports
import { Button } from "@makeplane/propel/components/button";
import { Icon } from "@makeplane/propel/components/icon";
import { AddOutline } from "@makeplane/propel/icons";
import { ConfirmDialog } from "@plane/blocks/dialog";
import { setToast } from "@plane/blocks/toast";
import { useTranslation } from "@plane/i18n";
import type { TTimeWeek, TWeekWork } from "@plane/types";
// components
import { PortalListLoader, PortalLoadError } from "@/components/client-portal/portal/load-states";
import { getTimeError, today, useDuration } from "@/components/time-tracking/helper";
// hooks
import { useUser } from "@/hooks/store/user";
import useReloadConfirmations from "@/hooks/use-reload-confirmation";
import { useReloadTime } from "@/hooks/use-time-tracking";
import { useTimeWeek } from "@/hooks/use-time-weeks";
// services
import { TimeWeeksService } from "@/services/time-weeks.service";
// local imports
import { AddRowDialog } from "./add-row";
import { CellEntries } from "./cell-entries";
import { DayView } from "./day-view";
import type { TCellPlace, TShownRow } from "./helper";
import { getCell, getCellKey, getSentBack, useAnyOf, useIsPhone, useRowName, useWeekDates } from "./helper";
import { RowName } from "./row-name";
import { SendWeekDialog } from "./send-week-dialog";
import { SentBackList } from "./sent-back-list";
import type { TCellDraft } from "./use-cell-saver";
import { useCellSaver } from "./use-cell-saver";
import { WeekGrid } from "./week-grid";
import { WeekState } from "./week-state";
import { PERSON_PARAM, WEEK_PARAM, WeekSwitch } from "./week-switch";

const timeWeeksService = new TimeWeeksService();

// A day in the address: "2026-12-21" matches, "21-12-2026" and "2026-12" don't
// https://regex101.com/?flavor=javascript&regex=%5E%5Cd%7B4%7D-%5Cd%7B2%7D-%5Cd%7B2%7D%24&flags=gm&testString=2026-12-21%0A21-12-2026%0A2026-12
const DAY = /^\d{4}-\d{2}-\d{2}$/;

const COUNTED: ReadonlySet<TCellDraft["status"]> = new Set(["saving", "saved"]);

type TWeekViewProps = {
  workspaceSlug: string;
  week: TTimeWeek;
  userId?: string;
  showWeek: (week: TTimeWeek) => Promise<unknown>;
  onUnsavedChange: (hasUnsaved: boolean) => void;
};

/** One week of one person. Another week starts with everything fresh. */
const WeekView = observer(function WeekView(props: TWeekViewProps) {
  const { workspaceSlug, week, userId, showWeek, onUnsavedChange } = props;
  // states
  // The rows stay where they are while someone fills them in, also when one is empty for a moment
  const [works, setWorks] = useState<TWeekWork[]>(week.rows);
  const [day, setDay] = useState(() =>
    week.days.some(({ date }) => date === week.today) ? week.today : week.first_day
  );
  const [open, setOpen] = useState<"add" | "send" | undefined>();
  const [openCell, setOpenCell] = useState<{ place: TCellPlace; cellId: string } | undefined>();
  const [isBusy, setIsBusy] = useState(false);
  const [hasFixes, setHasFixes] = useState(false);
  // refs
  const headingRef = useRef<HTMLHeadingElement>(null);
  const statusRef = useRef<HTMLDivElement>(null);
  // Sending or taking back removes the button that was pressed
  const movesFocus = useRef(false);
  // hooks
  const saver = useCellSaver({ workspaceSlug, week, userId, showWeek });
  const reloadTime = useReloadTime();
  const isPhone = useIsPhone();
  const { t } = useTranslation();
  const formatDuration = useDuration();
  const { formatLong } = useWeekDates();
  const getName = useRowName();
  const anyOf = useAnyOf();
  const leaveQuestion = t("time_weeks.week.leave");
  const { setShowAlert } = useReloadConfirmations(true, leaveQuestion);

  const hasUnsaved = saver.hasUnsaved || hasFixes;
  useEffect(() => {
    setShowAlert(hasUnsaved);
    onUnsavedChange(hasUnsaved);
    return () => onUnsavedChange(false);
  }, [hasUnsaved, setShowAlert, onUnsavedChange]);

  // Rows that came in from elsewhere, such as a timer that was saved
  const allWorks = uniqBy([...works, ...week.rows], "key");
  if (allWorks.length !== works.length) setWorks(allWorks);

  // derived values
  const isOwn = !userId;
  const saved = new Map(week.rows.map((row) => [row.key, row]));
  const rows: TShownRow[] = allWorks
    // oxlint-disable-next-line oxc/no-map-spread
    .map((work) => {
      const row = saved.get(work.key);
      return { ...(row ?? work), cells: row?.cells ?? {}, canOpen: row?.can_open ?? true };
    })
    // The server found a line for it, so its hours are in the row with that line
    .filter(
      (row) =>
        saved.has(row.key) ||
        row.service_id !== null ||
        !week.suggested_rows.some(({ key }) => key === row.key) ||
        !week.rows.some(({ project_id, issue_id }) => project_id === row.project_id && issue_id === row.issue_id)
    );
  const allSentBack = getSentBack(rows);
  const sentBack = isOwn && week.asks_approval ? allSentBack : [];
  const isEmpty = rows.length === 0;
  const canSend =
    isOwn && week.asks_approval && week.state === "open" && week.first_day <= week.today && week.total_minutes > 0;

  useEffect(() => {
    if (!movesFocus.current) return;
    movesFocus.current = false;
    // Where the week says how it stands. An open one says nothing, so then it's the week itself
    (statusRef.current ?? headingRef.current)?.focus();
  }, [week.state, allSentBack.length]);

  const getMinutes = (place: TCellPlace) => {
    const draft = saver.drafts[getCellKey(place)];
    return draft && COUNTED.has(draft.status) ? draft.minutes : (getCell(place)?.minutes ?? 0);
  };

  const reload = async () => {
    await saver.reload();
    void reloadTime();
  };

  const send = async () => {
    const sent = await timeWeeksService.sendWeek(workspaceSlug, week.first_day);
    movesFocus.current = true;
    setOpen(undefined);
    const isApproved = sent.state === "approved";
    const names = week.waits_for.length ? anyOf(week.waits_for) : undefined;
    const sentTitle = names ? t("time_weeks.send.sent_to", { names }) : t("time_weeks.send.sent");
    setToast({
      type: "success",
      title: isApproved ? t("time_weeks.send.approved") : sentTitle,
    });
    await reload();
  };

  const run = async (request: () => Promise<unknown>, title: string) => {
    setIsBusy(true);
    try {
      await request();
    } catch (error) {
      setToast({ type: "error", title, message: getTimeError(error) ?? t("time_weeks.week.no_connection") });
      // Someone may have decided in the meantime
      void saver.reload();
    } finally {
      setIsBusy(false);
    }
  };

  const takeBack = async () => {
    await timeWeeksService.takeWeekBack(workspaceSlug, week.first_day);
    movesFocus.current = true;
    setToast({ type: "success", title: t("time_weeks.state.taken_back") });
    await reload();
  };

  /** The cell whose entries are open, as it is now. Hours that were just typed have to be in the week first. */
  const getOpenPlace = (): TCellPlace | undefined => {
    if (!openCell) return undefined;
    const { date } = openCell.place;
    const place = { row: rows.find(({ key }) => key === openCell.place.row.key) ?? openCell.place.row, date };
    const draft = saver.drafts[getCellKey(place)];
    return draft && (COUNTED.has(draft.status) || !getCell(place)) ? undefined : place;
  };

  const view = {
    week,
    rows,
    saver,
    getMinutes,
    onOpenEntries: (place: TCellPlace, cellId: string) => setOpenCell({ place, cellId }),
  };

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-3">
        <div className="grow">
          <WeekSwitch
            workspaceSlug={workspaceSlug}
            week={week}
            userId={userId}
            headingRef={headingRef}
            // eslint-disable-next-line no-alert
            canLeave={() => !hasUnsaved || window.confirm(leaveQuestion)}
          />
        </div>
        {canSend && (
          <Button
            variant="primary"
            size="md"
            stretch="auto"
            label={t("time_weeks.send.open")}
            disabled={hasUnsaved}
            onClick={() => setOpen("send")}
          />
        )}
      </div>
      {sentBack.length > 0 ? (
        <SentBackList
          workspaceSlug={workspaceSlug}
          items={sentBack}
          isRestApproved={week.rows.some(({ cells }) =>
            Object.values(cells).some(({ entries }) => entries.some(({ approval }) => approval === "approved"))
          )}
          onReload={reload}
          onSend={send}
          onUnsavedChange={setHasFixes}
        />
      ) : (
        <WeekState
          ref={statusRef}
          week={week}
          isOwn={isOwn}
          sentBack={allSentBack.length}
          isBusy={isBusy}
          onTakeBack={() => void run(takeBack, t("time_weeks.state.not_taken_back"))}
        />
      )}
      {isEmpty && <EmptyWeek week={week} onUse={() => setWorks(week.suggested_rows)} />}
      {!isEmpty && isPhone && <DayView {...view} day={day} onDayChange={setDay} />}
      {!isEmpty && !isPhone && <WeekGrid {...view} />}
      {week.can_edit && (
        <span className="self-start">
          <Button
            variant="secondary"
            size="md"
            stretch="auto"
            icon={<Icon icon={AddOutline} />}
            label={t("time_weeks.week.add_row")}
            onClick={() => setOpen("add")}
          />
        </span>
      )}
      <AddRowDialog
        workspaceSlug={workspaceSlug}
        userId={userId}
        day={week.today < week.last_day && week.today >= week.first_day ? week.today : week.first_day}
        isOpen={open === "add"}
        onClose={() => setOpen(undefined)}
        onAdd={(work) => setWorks((current) => uniqBy([...current, work], "key"))}
      />
      <SendWeekDialog
        week={week}
        isOpen={open === "send"}
        isSending={isBusy}
        onClosed={() => statusRef.current?.focus()}
        onClose={() => setOpen(undefined)}
        onOpenDay={(date) => {
          setOpen(undefined);
          setDay(date);
        }}
        onSend={() => void run(send, t("time_weeks.send.failed"))}
      />
      <CellEntries
        workspaceSlug={workspaceSlug}
        week={week}
        userId={userId}
        place={getOpenPlace()}
        cellId={openCell?.cellId ?? ""}
        onClose={() => setOpenCell(undefined)}
        onSaved={reload}
      />
      <ConfirmDialog
        isOpen={saver.toDelete !== undefined}
        title={t("time_weeks.week.delete_title")}
        content={
          saver.toDelete
            ? t("time_weeks.week.delete_description", {
                name: getName(saver.toDelete.row),
                hours: formatDuration(getCell(saver.toDelete)?.minutes ?? 0),
                date: formatLong(saver.toDelete.date),
              })
            : ""
        }
        primaryButtonText={{ loading: t("time.remove.action"), default: t("time.remove.action") }}
        secondaryButtonText={t("time.form.cancel")}
        isSubmitting={false}
        handleClose={() => saver.answerDelete(false)}
        handleSubmit={() => saver.answerDelete(true)}
      />
    </div>
  );
});

/** A week without time. Last week's rows are a good start. */
function EmptyWeek(props: { week: TTimeWeek; onUse: () => void }) {
  const { week, onUse } = props;
  // hooks
  const { t } = useTranslation();
  const getName = useRowName();
  // derived values
  const suggested = week.suggested_rows;

  if (!week.can_edit) return <p className="text-body-sm-regular text-secondary">{t("time_weeks.week.empty_other")}</p>;
  return (
    <div className="flex flex-col gap-4 rounded-lg border border-subtle p-4">
      <p className="text-body-sm-regular text-secondary">
        {t(suggested.length ? "time_weeks.week.empty" : "time_weeks.week.empty_first")}
      </p>
      {suggested.length > 0 && (
        <>
          <ul className="flex flex-col divide-y divide-subtle rounded-lg bg-layer-1 px-3">
            {suggested.map((work) => {
              const row = { ...work, cells: {}, canOpen: false };
              return (
                <li key={work.key} className="py-2">
                  <RowName row={row} name={getName(row)} />
                </li>
              );
            })}
          </ul>
          <span className="self-start">
            <Button variant="primary" size="md" stretch="auto" label={t("time_weeks.week.use_rows")} onClick={onUse} />
          </span>
        </>
      )}
    </div>
  );
}

/** The week someone fills in: their own, or for admins and managers someone else's. */
export const MyWeek = observer(function MyWeek(props: {
  workspaceSlug: string;
  /** Whether hours would be lost when someone leaves. Links ask by themselves. */
  onUnsavedChange: (hasUnsaved: boolean) => void;
}) {
  const { workspaceSlug, onUnsavedChange } = props;
  // router
  const searchParams = useSearchParams();
  // store hooks
  const { data: currentUser } = useUser();
  // derived values
  const param = searchParams.get(WEEK_PARAM) ?? "";
  const day = DAY.test(param) ? param : undefined;
  const person = searchParams.get(PERSON_PARAM);
  const userId = person && person !== currentUser?.id ? person : undefined;
  // hooks
  const { data: week, error, mutate } = useTimeWeek(workspaceSlug, day, userId);
  const { t } = useTranslation();

  const isAsked = ({ first_day, last_day, user_id }: TTimeWeek) => {
    const asked = day ?? today();
    return first_day <= asked && asked <= last_day && user_id === (userId ?? currentUser?.id);
  };

  /** A cell that saves while someone opens another week answers for the week before. */
  const showWeek = async (data: TTimeWeek) => {
    if (isAsked(data)) await mutate(data, { revalidate: false });
  };

  // The week from before is still there while another one loads
  if (error && !(week && isAsked(week))) {
    const message = getTimeError(error);
    return message ? (
      <p className="text-body-sm-regular text-secondary">{message}</p>
    ) : (
      <PortalLoadError onRetry={() => void mutate()} />
    );
  }
  if (!week) return <PortalListLoader />;
  return (
    <section aria-label={t("time_weeks.tabs.week")}>
      <WeekView
        key={`${week.user_id}_${week.first_day}`}
        workspaceSlug={workspaceSlug}
        week={week}
        userId={userId}
        showWeek={showWeek}
        onUnsavedChange={onUnsavedChange}
      />
    </section>
  );
});
