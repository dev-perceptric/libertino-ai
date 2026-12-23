/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useEffect, useRef, useState } from "react";
import type { ReactNode, Ref } from "react";
import { observer } from "mobx-react";
import Link from "next/link";
// plane imports
import { AnchorButton } from "@makeplane/propel/components/anchor-button";
import { Button } from "@makeplane/propel/components/button";
import { Icon } from "@makeplane/propel/components/icon";
import { IconButton } from "@makeplane/propel/components/icon-button";
import { Menu, MenuContent, MenuItem, MenuTrigger } from "@makeplane/propel/components/menu";
import {
  ApproverOutline,
  ClockOutline,
  MoreHorizontalOutline,
  UndoOutline,
  WarningTriangleOutline,
} from "@makeplane/propel/icons";
import { Breadcrumbs } from "@plane/blocks/breadcrumb";
import { Header } from "@plane/blocks/layout";
import { setToast } from "@plane/blocks/toast";
import { useTranslation } from "@plane/i18n";
import type { TWeekMark, TWeekReview } from "@plane/types";
import { cn } from "@plane/utils";
// components
import { NotAuthorizedView } from "@/components/auth-screens/not-authorized-view";
import { PersonLabel } from "@/components/common/person-label";
import { PortalListLoader, PortalLoadError } from "@/components/client-portal/portal/load-states";
import { BreadcrumbLink } from "@/components/common/breadcrumb-link";
import { AppHeader } from "@/components/core/app-header";
import { ContentWrapper } from "@/components/core/content-wrapper";
import { PageHead } from "@/components/core/page-title";
import { useWeekDates } from "@/components/my-week/helper";
import { RecordActivityList } from "@/components/record-activity/record-activity-list";
import { ApprovalBadge } from "@/components/time-tracking/approval-badge";
import { getTimeError, isChanged, showTimeError, useDuration } from "@/components/time-tracking/helper";
// hooks
import { useUser } from "@/hooks/store/user";
import { useAppRouter } from "@/hooks/use-app-router";
import { useReloadApprovals } from "@/hooks/use-approvals";
import useReloadConfirmations from "@/hooks/use-reload-confirmation";
import { useTimer } from "@/hooks/use-time-tracking";
import { useWeekReview } from "@/hooks/use-time-weeks";
// services
import { ApprovalsService } from "@/services/approvals.service";
import { TimeWeeksService } from "@/services/time-weeks.service";
// local imports
import type { TSeen } from "./helper";
import { getAnchorId, getEntries, getMarkTarget, getSeen } from "./helper";
import { ReopenDialog } from "./reopen-dialog";
import { ReviewDay } from "./review-day";
import { ReviewEntry } from "./review-entry";

const approvalsService = new ApprovalsService();
const timeWeeksService = new TimeWeeksService();

/** How far the search for the next week goes. */
const PAGE = 50;

type TNotes = Readonly<Record<string, string>>;

const jumpTo = (id: string | undefined) => {
  const target = id ? document.getElementById(id) : null;
  target?.scrollIntoView({ block: "start" });
  target?.focus({ preventScroll: true });
};

type TReviewProps = {
  workspaceSlug: string;
  week: TWeekReview;
  onReload: () => Promise<TWeekReview | undefined>;
  /** It opened by itself after the one before was decided, so the focus starts here. */
  takesFocus: boolean;
  onOpenNext: () => void;
};

const Review = observer(function Review(props: TReviewProps) {
  const { workspaceSlug, week, onReload, takesFocus, onOpenNext } = props;
  // router
  const router = useAppRouter();
  // states
  const [notes, setNotes] = useState<TNotes>({});
  const [isChecked, setIsChecked] = useState(false);
  const [isDeciding, setIsDeciding] = useState(false);
  const [isReopening, setIsReopening] = useState(false);
  const [notice, setNotice] = useState<"changed" | "last" | undefined>();
  const [seen, setSeen] = useState<TSeen | undefined>();
  // refs
  const headingRef = useRef<HTMLHeadingElement>(null);
  const noticeRef = useRef<HTMLDivElement>(null);
  // store hooks
  const { data: currentUser } = useUser();
  // hooks
  const { timer } = useTimer(workspaceSlug);
  const reloadApprovals = useReloadApprovals();
  const { t } = useTranslation();
  const { setShowAlert } = useReloadConfirmations(true, t("time_weeks.review.leave"));
  const { formatRange, formatLong } = useWeekDates();
  const formatDuration = useDuration();
  // derived values
  const { person, room_minutes, billed_share } = week;
  const isOwn = person.id === currentUser?.id;
  const waiting = getEntries(week).filter(({ approval }) => approval === "waiting");
  // A note for an entry that's gone or decided isn't sent
  const sentBack = waiting.filter(({ id }) => notes[id] !== undefined);
  const missing = sentBack.filter(({ id }) => !notes[id]?.trim());
  const hasUnsaved = sentBack.some(({ id }) => notes[id]?.trim());
  const daysWithTime = week.days.filter(({ entries }) => entries.length);
  const difference = room_minutes ? week.total_minutes - room_minutes : 0;

  useEffect(() => setShowAlert(hasUnsaved), [hasUnsaved, setShowAlert]);

  useEffect(() => {
    if (takesFocus) headingRef.current?.focus();
  }, [takesFocus]);

  // The buttons to decide are gone by then
  useEffect(() => {
    if (notice === "last") noticeRef.current?.focus();
  }, [notice]);

  const facts = [
    formatDuration(week.total_minutes),
    billed_share !== null && t("time_weeks.review.billed", { percent: billed_share }),
    difference !== 0 &&
      t(difference < 0 ? "time_weeks.review.less" : "time_weeks.review.more", {
        hours: formatDuration(Math.abs(difference)),
      }),
  ].filter(Boolean);

  const getMarkText = (mark: TWeekMark) =>
    mark.key === "long_day"
      ? t("time_weeks.review.mark.long_day", { hours: formatDuration(mark.minutes), date: formatLong(mark.date) })
      : t(`time_weeks.review.mark.${mark.key}`, { count: mark.count });

  const setNote = (entryId: string, note: string | undefined) =>
    setNotes((current) => {
      const { [entryId]: _, ...rest } = current;
      return note === undefined ? rest : { ...rest, [entryId]: note };
    });

  const openNext = async () => {
    const { results } = await approvalsService.list(workspaceSlug, "mine", PAGE, 0);
    const next = results.find(({ kind, record_id }) => kind === "time" && record_id !== week.id);
    if (next) {
      onOpenNext();
      router.push(next.card.url);
    } else setNotice("last");
  };

  const decide = async () => {
    setIsChecked(true);
    if (missing[0]) {
      document.querySelector<HTMLElement>(`#${getAnchorId(missing[0].id)} textarea`)?.focus();
      return;
    }
    setIsDeciding(true);
    try {
      await timeWeeksService.decide(workspaceSlug, week.id, {
        version: week.version,
        send_back: sentBack.map(({ id }) => ({ entry_id: id, note: (notes[id] ?? "").trim() })),
      });
      const names = { name: person.name, count: sentBack.length };
      setToast({
        type: "success",
        title: t(sentBack.length ? "time_weeks.review.done_sent_back" : "time_weeks.review.done", names),
      });
      void reloadApprovals();
      await onReload();
      setNotes({});
      await openNext();
    } catch (error) {
      if (isChanged(error)) setNotice("changed");
      else {
        showTimeError(t("time_weeks.review.failed"), error, t("time_weeks.week.no_connection"));
        // Someone else may have decided. Then there's nothing left to do here
        void onReload();
        void reloadApprovals();
      }
    } finally {
      setIsDeciding(false);
    }
  };

  const showChanges = async () => {
    setSeen(getSeen(week));
    await onReload();
    setNotice(undefined);
  };

  const approveLabel = () => {
    if (!sentBack.length) return t("time_weeks.review.approve");
    if (sentBack.length === waiting.length) return t("time_weeks.review.send_back", { count: sentBack.length });
    return t("time_weeks.review.approve_some", {
      approved: waiting.length - sentBack.length,
      sent_back: sentBack.length,
    });
  };

  return (
    <div className="mx-auto flex w-full max-w-4xl flex-col gap-5">
      <div className="flex items-start justify-between gap-4">
        <div className="flex min-w-0 flex-col gap-2">
          <PersonLabel name={person.name} avatarUrl={person.avatar_url} />
          <h1
            ref={headingRef}
            tabIndex={-1}
            className="rounded-sm text-h4-semibold break-words text-primary outline-none focus-visible:ring-2 focus-visible:ring-accent-strong"
          >
            {formatRange(week.first_day, week.last_day)}
          </h1>
          <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-body-sm-regular text-secondary tabular-nums">
            {week.total_minutes > 0 && facts.join(" · ")}
            {!week.can_decide && <ApprovalBadge approval={week.state === "sent" ? "waiting" : week.state} />}
          </p>
        </div>
        {week.can_reopen && !week.can_decide && (
          <Menu>
            <MenuTrigger
              render={
                <IconButton
                  variant="ghost"
                  size="lg"
                  aria-label={t("aria_labels.common.more_actions")}
                  icon={<Icon icon={MoreHorizontalOutline} />}
                />
              }
            />
            <MenuContent side="bottom" align="end">
              <MenuItem
                icon={<Icon icon={UndoOutline} />}
                label={t("time_weeks.reopen.action")}
                onClick={() => setIsReopening(true)}
              />
            </MenuContent>
          </Menu>
        )}
      </div>
      {week.marks.length > 0 && (
        <ul className="flex flex-wrap gap-2" aria-label={t("time_weeks.review.look_at")}>
          {week.marks.map((mark) => (
            <li key={mark.key === "long_day" ? mark.date : mark.key}>
              <button
                type="button"
                className="flex min-h-7 cursor-pointer items-center gap-1.5 rounded-md border border-warning-strong bg-warning-subtle px-2 py-1 text-left text-caption-md-medium text-primary outline-none hover:underline focus-visible:ring-2 focus-visible:ring-accent-strong"
                onClick={() => jumpTo(getMarkTarget(week, mark))}
              >
                <WarningTriangleOutline className="size-3.5 shrink-0 text-warning-primary" aria-hidden />
                {getMarkText(mark)}
              </button>
            </li>
          ))}
        </ul>
      )}
      {notice === "changed" && (
        <Notice
          text={t("time_weeks.review.changed", { name: person.name })}
          action={
            <Button
              variant="secondary"
              size="md"
              stretch="auto"
              label={t("time_weeks.review.show_changes")}
              onClick={() => void showChanges()}
            />
          }
        />
      )}
      {notice === "last" && (
        <Notice
          ref={noticeRef}
          text={t("time_weeks.review.last")}
          action={
            <AnchorButton
              variant="secondary"
              size="md"
              label={t("time_weeks.review.to_inbox")}
              render={<Link href={`/${workspaceSlug}/approvals/`} />}
            />
          }
        />
      )}
      {daysWithTime.length === 0 && (
        <p className="text-body-sm-regular text-secondary">{t("time_weeks.review.empty", { name: person.name })}</p>
      )}
      {daysWithTime.map((day) => (
        <ReviewDay key={day.date} day={day}>
          {day.entries.map((entry) => (
            <ReviewEntry
              key={entry.id}
              workspaceSlug={workspaceSlug}
              weekId={week.id}
              entry={entry}
              old={seen?.get(entry.id) ?? entry.was}
              isNew={seen !== undefined && !seen.has(entry.id)}
              canDecide={week.can_decide}
              canReopen={week.can_reopen && !week.can_decide}
              note={notes[entry.id]}
              isNoteMissing={isChecked && !notes[entry.id]?.trim()}
              onNoteChange={(note) => setNote(entry.id, note)}
              onReload={onReload}
            />
          ))}
        </ReviewDay>
      ))}
      {week.can_decide && (
        <div
          className={cn(
            "sticky -bottom-2 flex flex-wrap items-center gap-3 rounded-lg border border-subtle bg-surface-1 p-3 shadow-raised-200",
            // On a phone the timer floats in the corner below
            timer && "max-md:bottom-18"
          )}
        >
          <Button
            variant="primary"
            size="lg"
            stretch="auto"
            icon={<Icon icon={ApproverOutline} />}
            label={approveLabel()}
            loading={isDeciding}
            disabled={notice === "changed"}
            onClick={() => void decide()}
          />
          {missing.length > 0 && (
            <p role="status" className="text-body-xs-regular text-secondary">
              {t("time_weeks.review.note_missing")}
            </p>
          )}
        </div>
      )}
      {!week.can_decide && week.state === "sent" && (
        <p className="text-body-xs-regular text-secondary">
          {t(isOwn ? "time_weeks.review.own" : "time_weeks.review.not_yours")}
        </p>
      )}
      <section className="flex flex-col gap-2 border-t border-subtle pt-5">
        <h2 className="text-body-sm-semibold text-primary">{t("time_weeks.review.history")}</h2>
        <RecordActivityList
          // Shows what was decided just now
          key={`${week.state}_${week.version}`}
          workspaceSlug={workspaceSlug}
          recordType="time_week"
          recordId={week.id}
          fieldLabel={(field) => field}
        />
      </section>
      <ReopenDialog
        workspaceSlug={workspaceSlug}
        weekId={week.id}
        name={person.name}
        isOpen={isReopening}
        onClose={() => setIsReopening(false)}
        onDone={() => {
          setNotice(undefined);
          return onReload();
        }}
      />
    </div>
  );
});

function Notice(props: { ref?: Ref<HTMLDivElement>; text: string; action: ReactNode }) {
  const { ref, text, action } = props;

  return (
    <div
      ref={ref}
      role="status"
      tabIndex={-1}
      className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-lg border border-subtle bg-layer-1 px-4 py-3 outline-none focus-visible:ring-2 focus-visible:ring-accent-strong"
    >
      <p className="min-w-0 flex-1 text-body-sm-regular break-words text-primary">{text}</p>
      {action}
    </div>
  );
}

/** One week of someone else, for whoever says yes to it. */
export const WeekReviewPage = observer(function WeekReviewPage(props: { workspaceSlug: string; weekId: string }) {
  const { workspaceSlug, weekId } = props;
  // states
  // The week that was decided before this one opened
  const [cameFrom, setCameFrom] = useState<string | undefined>();
  // hooks
  const { data: week, error, mutate } = useWeekReview(workspaceSlug, weekId);
  const { t } = useTranslation();
  const { formatRange } = useWeekDates();
  // derived values
  const title = week ? `${week.person.name}, ${formatRange(week.first_day, week.last_day)}` : undefined;

  // The server says no with a reason. Without one it couldn't be reached
  if (error && getTimeError(error)) return <NotAuthorizedView section="general" />;
  return (
    <>
      <PageHead title={title} />
      <AppHeader
        header={
          <Header>
            <Header.LeftItem>
              <Breadcrumbs>
                <Breadcrumbs.Item
                  component={
                    <BreadcrumbLink
                      href={`/${workspaceSlug}/approvals/`}
                      label={t("approvals.title")}
                      icon={<ApproverOutline className="size-4 text-tertiary" />}
                    />
                  }
                />
                <Breadcrumbs.Item
                  component={
                    <BreadcrumbLink
                      label={week?.person.name ?? t("time.title")}
                      icon={<ClockOutline className="size-4 text-tertiary" />}
                      isLast
                    />
                  }
                />
              </Breadcrumbs>
            </Header.LeftItem>
          </Header>
        }
      />
      <ContentWrapper>
        <div className="h-full w-full overflow-y-auto px-4 py-6 md:px-8">
          {!week && error && <PortalLoadError onRetry={() => void mutate()} />}
          {!week && !error && <PortalListLoader />}
          {week && (
            <Review
              // Another week starts with no notes and nothing marked
              key={week.id}
              workspaceSlug={workspaceSlug}
              week={week}
              onReload={() => mutate()}
              takesFocus={cameFrom !== undefined && cameFrom !== week.id}
              onOpenNext={() => setCameFrom(week.id)}
            />
          )}
        </div>
      </ContentWrapper>
    </>
  );
});
