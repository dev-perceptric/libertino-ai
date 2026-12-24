/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { observer } from "mobx-react";
// plane imports
import { Button } from "@makeplane/propel/components/button";
import { Icon } from "@makeplane/propel/components/icon";
import { IconButton } from "@makeplane/propel/components/icon-button";
import { AddOutline, DownloadOutline, TimelineOutline, UndoOutline } from "@makeplane/propel/icons";
import { Breadcrumbs } from "@plane/blocks/breadcrumb";
import { ConfirmDialog } from "@plane/blocks/dialog";
import { EmptyStateCompact } from "@plane/blocks/empty-state";
import { Header } from "@plane/blocks/layout";
import { Loader } from "@plane/blocks/skeleton";
import { setToast } from "@plane/blocks/toast";
import { EUserPermissions, EUserPermissionsLevel } from "@plane/constants";
import { useTranslation } from "@plane/i18n";
import type { TBooking, TPlanPerson, TPlanPlaceholder } from "@plane/types";
import { addDays, guessBooking } from "@plane/utils";
// components
import { NotPlannedButton, NotPlannedPanel } from "@/components/left-to-plan/not-planned-panel";
import { PortalLoadError } from "@/components/client-portal/portal/load-states";
import { BreadcrumbLink } from "@/components/common/breadcrumb-link";
import { AppHeader } from "@/components/core/app-header";
import { ContentWrapper } from "@/components/core/content-wrapper";
import { PageHead } from "@/components/core/page-title";
import { today } from "@/components/time-tracking/helper";
// hooks
import { useCommandPalette } from "@/hooks/store/use-command-palette";
import { useProject } from "@/hooks/store/use-project";
import { useWorkspace } from "@/hooks/store/use-workspace";
import { useUser, useUserPermissions } from "@/hooks/store/user";
import { useProjectBars } from "@/hooks/use-left-to-plan";
import useLocalStorage from "@/hooks/use-local-storage";
import { usePlan } from "@/hooks/use-planning";
import useSize from "@/hooks/use-window-size";
// services
import { PlanningService } from "@/services/planning.service";
// local imports
import type { TNewBooking } from "./board";
import { Board } from "./board";
import type { TBookingForm, TStartBooking } from "./booking-dialog";
import { BookingDialog } from "./booking-dialog";
import { exportPlan } from "./export-plan";
import { HandOverDialog, MoveDialog } from "./hand-over-dialog";
import { DAYS_IN_WEEK, findRow, getRowId, HEADER_HEIGHT, isPlaceholder, toBooked, TWO_WEEKS } from "./helper";
import { PersonPanel } from "./person-panel";
import { PhonePlan } from "./phone-plan";
import { PlaceholderDialog } from "./placeholder-dialog";
import { PlanToolbar } from "./plan-toolbar";
import { SelectionBar } from "./selection-bar";
import { SettingsDialog } from "./settings-dialog";
import type { TBookingMove } from "./use-board-drag";
import { usePlanChange } from "./use-plan-change";
import type { TPlanRow } from "./use-plan-rows";
import { usePlanRows } from "./use-plan-rows";
import { countFilters, NO_FILTERS, usePlanViewState } from "./use-plan-view";

const planningService = new PlanningService();

const PHONE_WIDTH = 768;
const LOADING_ROWS = ["1", "2", "3", "4", "5", "6", "7", "8", "9", "10"];
const NO_PICKS: ReadonlySet<string> = new Set();
const NOTHING_FOLDED: string[] = [];
const NO_PROJECTS: string[] = [];
const TYPING = "input, textarea, select, [contenteditable=true], [role=dialog]";

type TOpen =
  | { kind: "booking"; form: TBookingForm }
  | { kind: "move" | "hand_over" | "delete" | "settings"; bookings?: readonly TBooking[] }
  | { kind: "placeholder"; placeholder: TPlanPlaceholder | null }
  | { kind: "give"; placeholder: TPlanPlaceholder }
  | { kind: "delete_placeholder"; placeholder: TPlanPlaceholder; count: number };

const toPicked = ({ id, version }: TBooking) => ({ id, version });

const toOption = ({ id, name }: TPlanPerson | TPlanPlaceholder) => ({ id, name });

/** Who works on what in the coming weeks. */
export const PlanningPage = observer(function PlanningPage(props: { workspaceSlug: string }) {
  const { workspaceSlug } = props;
  // states
  const [open, setOpen] = useState<TOpen | null>(null);
  const [rowId, setRowId] = useState<string | null>(null);
  const [isNotPlannedOpen, setIsNotPlannedOpen] = useState(false);
  const [picked, setPicked] = useState(NO_PICKS);
  const [isDeleting, setIsDeleting] = useState(false);
  // refs
  const isDragging = useRef(false);
  const lastPicked = useRef<string | null>(null);
  // store hooks
  const { currentWorkspace } = useWorkspace();
  const { data: reader } = useUser();
  const { allowPermissions } = useUserPermissions();
  const { toggleCreateProjectModal } = useCommandPalette();
  const { workspaceProjectIds } = useProject();
  // hooks
  const { t } = useTranslation();
  const [width = 0] = useSize();
  const { view, setView, startsOn } = usePlanViewState();
  const { storedValue: folded, setValue: setFolded } = useLocalStorage<string[]>(
    `plan_folded_${workspaceSlug}`,
    NOTHING_FOLDED
  );
  // derived values
  const isPhone = width < PHONE_WIDTH;
  const isAdmin = allowPermissions([EUserPermissions.ADMIN], EUserPermissionsLevel.WORKSPACE);
  const canView = isAdmin || allowPermissions([EUserPermissions.MEMBER], EUserPermissionsLevel.WORKSPACE);
  const days = isPhone ? DAYS_IN_WEEK : view.span;
  const { data: plan, error, mutate } = usePlan(workspaceSlug, { first: view.first, days }, { canView, isDragging });
  const { changes, questions, isAsking } = usePlanChange(workspaceSlug, plan);
  // A list on a phone has its own way to group
  const shownView = useMemo(() => (isPhone ? { ...view, by: "person" as const } : view), [isPhone, view]);
  const rows = usePlanRows(plan, shownView);
  const { data: projectBars } = useProjectBars(
    workspaceSlug,
    rows?.groups?.map(({ project }) => project.id) ?? NO_PROJECTS
  );
  const foldedProjects = useMemo(() => new Set(folded ?? NOTHING_FOLDED), [folded]);
  const needsProject = Boolean(isAdmin && plan && !plan.projects.some((project) => project.is_open));
  const projectCount = workspaceProjectIds?.length;
  const undoable = plan?.undo;
  // While a dialog is open, undo would change what's behind it
  const undoId = open || isAsking ? undefined : undoable?.id;

  // The first project was made a moment ago, and the plan doesn't know it yet
  useEffect(() => {
    if (needsProject && projectCount) void changes.reload();
  }, [needsProject, projectCount, changes]);

  useEffect(() => {
    if (!undoId) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      const isUndo = event.key.toLowerCase() === "z" && (event.ctrlKey || event.metaKey) && !event.shiftKey;
      const isTyping = event.target instanceof Element && event.target.closest(TYPING);
      if (!isUndo || isTyping) return;
      event.preventDefault();
      void changes.undo(undoId);
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [undoId, changes]);

  const clearPicks = useCallback(() => setPicked(NO_PICKS), []);

  const canBookAnyone = Boolean(plan && reader && (plan.can.book || plan.can.book_self));
  const pickedBookings = plan?.bookings.filter(({ id }) => picked.has(id)) ?? [];
  const canHandOver = pickedBookings.every(
    (booking) => !plan?.projects.find(({ id }) => id === booking.project_id)?.only_self
  );
  const openBooking = (booking: TBooking) => setOpen({ kind: "booking", form: { booking } });
  const openNew = (initial: TStartBooking | null) => setOpen({ kind: "booking", form: { initial } });
  const close = () => setOpen(null);

  const handleBook = async ({ rowId: id, project_id, first_day, last_day }: TNewBooking & { project_id: string }) => {
    if (!plan) return;
    const project = plan.projects.find((one) => one.id === project_id);
    const isNew = plan.people.some((person) => person.id === id) && !project?.team_ids.includes(id);
    await changes.change({
      request: (service, span, { add_people }) =>
        service.book(workspaceSlug, span, {
          project_id,
          first_day,
          last_day,
          user_ids: isPlaceholder(plan, id) ? [] : [id],
          placeholder_ids: isPlaceholder(plan, id) ? [id] : [],
          // The list says that it adds them, so picking the project was the yes
          add_people: add_people || isNew,
        }),
      done: ({ bookings: [booking] }) => ({
        title: t("planning.book.done", { name: findRow(plan, id)?.name ?? "", project: project?.name ?? "" }),
        action: booking && { label: t("planning.book.change"), onClick: () => openBooking(booking) },
      }),
    });
    if (isNew) void changes.reload();
  };

  const handleMove = async ({ booking, first_day, last_day, rowId: to }: TBookingMove) => {
    if (!plan) return;
    const booked = toBooked(plan, to);
    const isOther = to !== getRowId(booking);
    const nobody = { user_id: null, placeholder_id: null };
    await changes.change({
      booking,
      guess: [guessBooking(plan, booking, { first_day, last_day, ...(isOther && { ...nobody, ...booked }) })],
      request: (service, span, { scope, add_people }) =>
        service.changeBooking(workspaceSlug, span, booking, scope, {
          first_day,
          last_day,
          ...(isOther && booked),
          add_people,
        }),
      done: ({ bookings, left_out: leftOut }) => {
        const count = Math.max(1, bookings.length);
        return {
          title: isOther
            ? t("planning.change.handed_over", { count, name: findRow(plan, to)?.name ?? "" })
            : t("planning.change.moved", { count }),
          message: describeLeftOut(leftOut),
        };
      },
    });
  };

  /** What a repeat couldn't do, because those days are off. */
  const describeLeftOut = (count: number) => (count ? t("planning.form.left_out", { count }) : undefined);

  const handlePick = (booking: TBooking, row: TPlanRow | null) => {
    const next = new Set(picked);
    const bars =
      row?.bars.filter((bar) => bar.kind === "booking" && bar.booking.can_change).map(({ key }) => key) ?? [];
    const from = bars.indexOf(lastPicked.current ?? "");
    const to = bars.indexOf(booking.id);
    if (from >= 0 && to >= 0) for (const id of bars.slice(Math.min(from, to), Math.max(from, to) + 1)) next.add(id);
    else if (next.has(booking.id)) next.delete(booking.id);
    else next.add(booking.id);
    lastPicked.current = booking.id;
    setPicked(next);
  };

  const handleMoveMany = async (by: number) => {
    const answer = await changes.change({
      request: (service, span) =>
        service.changeBookings(workspaceSlug, span, {
          action: "move",
          bookings: pickedBookings.map(toPicked),
          days: by,
        }),
      done: () => ({ title: t("planning.change.moved", { count: pickedBookings.length }) }),
    });
    if (answer) clearPicks();
    return Boolean(answer);
  };

  const handleHandOver = async (to: { id: string; name: string }) => {
    if (!plan) return false;
    const answer = await changes.change({
      request: (service, span, { add_people }) =>
        service.changeBookings(workspaceSlug, span, {
          action: "hand_over",
          bookings: pickedBookings.map(toPicked),
          ...toBooked(plan, to.id),
          add_people,
        }),
      done: () => ({
        title: t("planning.change.handed_over", { count: pickedBookings.length, name: to.name }),
      }),
    });
    if (answer) clearPicks();
    return Boolean(answer);
  };

  const handleGive = async (placeholder: TPlanPlaceholder, to: { id: string; name: string }) => {
    const answer = await changes.change({
      request: (service, span, { add_people }) =>
        service.changeBookings(workspaceSlug, span, {
          action: "hand_over",
          from_placeholder_id: placeholder.id,
          user_id: to.id,
          add_people,
        }),
      done: ({ bookings, left_out: leftOut }) => ({
        title: t("planning.change.handed_over", { count: bookings.length, name: to.name }),
        message: leftOut ? t("planning.placeholder.stays", { count: leftOut, name: placeholder.name }) : undefined,
      }),
    });
    if (answer) setRowId(null);
    return Boolean(answer);
  };

  const handleCopyWeek = async (id: string, firstDay: string) => {
    if (!plan) return;
    await changes.change({
      request: (service, span, { add_people }) =>
        service.changeBookings(workspaceSlug, span, {
          action: "copy_week",
          first_day: firstDay,
          ...toBooked(plan, id),
          add_people,
        }),
      done: ({ bookings, left_out: leftOut }) => ({
        title: bookings.length
          ? t("planning.change.copied", { count: bookings.length })
          : t("planning.change.copied_none"),
        message: leftOut ? t("planning.change.copy_left_out", { count: leftOut }) : undefined,
      }),
    });
  };

  const deleteOne = async (booking: TBooking) => {
    await changes.change({
      booking,
      request: (service, span, { scope }) => service.deleteBooking(workspaceSlug, span, booking, scope),
      done: ({ removed }) => ({ title: t("planning.change.deleted", { count: Math.max(1, removed.length) }) }),
    });
  };

  const handleDeleteMany = async () => {
    setIsDeleting(true);
    const answer = await changes.change({
      request: (service, span) =>
        service.changeBookings(workspaceSlug, span, { action: "delete", bookings: pickedBookings.map(toPicked) }),
      done: () => ({ title: t("planning.change.deleted", { count: pickedBookings.length }) }),
    });
    setIsDeleting(false);
    close();
    if (answer) clearPicks();
  };

  const handleDeletePlaceholder = async (placeholder: TPlanPlaceholder, count: number) => {
    setIsDeleting(true);
    try {
      await planningService.deletePlaceholder(workspaceSlug, placeholder.id, count > 0);
      setToast({ type: "success", title: t("planning.placeholder.deleted") });
      setRowId(null);
      close();
    } catch (deleteError) {
      const { bookings } = deleteError as { bookings?: number };
      // Someone planned more for it in the meantime, or its work is outside of these days
      if (bookings) setOpen({ kind: "delete_placeholder", placeholder, count: bookings });
      else changes.fail(deleteError);
    } finally {
      setIsDeleting(false);
      void changes.reload();
    }
  };

  /** The server knows how many bookings go with it, also outside of these days. It refuses and says so. */
  const askDeletePlaceholder = (placeholder: TPlanPlaceholder) => {
    const isBooked = plan?.bookings.some((booking) => booking.placeholder_id === placeholder.id);
    if (isBooked) void handleDeletePlaceholder(placeholder, 0);
    else setOpen({ kind: "delete_placeholder", placeholder, count: 0 });
  };

  const handleDownload = () => {
    if (!plan || !rows) return;
    exportPlan(plan, rows, {
      file: `${workspaceSlug}-${t("planning.file_name")}`,
      columns: {
        person: t("planning.fields.person"),
        project: t("planning.fields.project"),
        first_day: t("planning.fields.first_day"),
        last_day: t("planning.fields.last_day"),
        hours: t("planning.fields.minutes"),
        is_firm: t("planning.fields.is_firm"),
        note: t("planning.fields.note"),
      },
      busy: t("planning.busy"),
      firm: t("planning.firm"),
      maybe: t("planning.maybe"),
      privateProject: t("planning.private_project"),
    });
  };

  const staying = plan?.people.filter((person) => !person.has_left) ?? [];
  const isFiltered = countFilters(view) > 0;
  const isEmpty = Boolean(rows && !(rows.groups ?? rows.rows).length);

  const renderHint = () => {
    if (!plan) return null;
    if (needsProject)
      return (
        <span className="flex flex-wrap items-center gap-x-3 gap-y-2">
          {t("planning.empty.no_project")}
          <Button
            variant="secondary"
            size="md"
            stretch="auto"
            label={t("create_project")}
            onClick={() => toggleCreateProjectModal(true)}
          />
        </span>
      );
    if (plan.people.length === 1 && isAdmin)
      return (
        <>
          {t("planning.empty.alone")}{" "}
          <Link
            href={`/${workspaceSlug}/settings/members/`}
            className="rounded-sm font-medium text-accent-primary outline-none hover:underline focus-visible:ring-2 focus-visible:ring-accent-strong"
          >
            {t("planning.empty.invite")}
          </Link>
        </>
      );
    if (plan.bookings.length) return null;
    return t(canBookAnyone ? "planning.empty.can_book" : "planning.empty.cannot");
  };
  const hint = renderHint();

  const renderBoard = () => {
    if (error && !plan) return <PortalLoadError onRetry={() => void mutate()} />;
    if (!plan || !rows)
      return (
        <Loader className="flex flex-col gap-px px-page-x">
          <Loader.Item height={`${HEADER_HEIGHT}px`} width="100%" />
          {LOADING_ROWS.map((key) => (
            <Loader.Item key={key} height="52px" width="100%" />
          ))}
        </Loader>
      );
    if (isEmpty)
      return (
        <EmptyStateCompact
          assetKey={isFiltered ? "search" : "calendar"}
          title={t(isFiltered ? "planning.empty.filter" : "planning.empty.projects")}
          actions={[
            isFiltered
              ? { label: t("planning.empty.clear"), variant: "secondary", onClick: () => setView(NO_FILTERS) }
              : { label: t("planning.by.person"), variant: "secondary", onClick: () => setView({ by: "person" }) },
          ]}
          rootClassName="py-16"
        />
      );
    return (
      <Board
        plan={plan}
        view={view}
        rows={rows}
        bars={projectBars}
        readerId={reader?.id}
        isDragging={isDragging}
        picked={picked}
        foldedProjects={foldedProjects}
        onFold={(id) =>
          setFolded(foldedProjects.has(id) ? [...foldedProjects].filter((one) => one !== id) : [...foldedProjects, id])
        }
        onOpenWeek={(first) => setView({ span: TWO_WEEKS, first })}
        onOpenRow={setRowId}
        onOpenBooking={openBooking}
        onBook={(booking) => void handleBook(booking)}
        onBookMore={openNew}
        onMove={(move) => void handleMove(move)}
        onPick={handlePick}
      >
        {plan.can.manage && view.by === "person" && (
          <div className="p-2">
            <Button
              variant="ghost"
              size="md"
              stretch="auto"
              icon={<Icon icon={AddOutline} />}
              label={t("planning.placeholder.add")}
              onClick={() => setOpen({ kind: "placeholder", placeholder: null })}
            />
          </div>
        )}
      </Board>
    );
  };

  return (
    <>
      <PageHead title={currentWorkspace?.name ? `${currentWorkspace.name} - ${t("planning.title")}` : undefined} />
      <AppHeader
        header={
          <Header>
            <Header.LeftItem>
              <Breadcrumbs>
                <Breadcrumbs.Item
                  component={
                    <BreadcrumbLink
                      label={t("planning.title")}
                      icon={<TimelineOutline className="size-4 text-tertiary" />}
                      isLast
                    />
                  }
                />
              </Breadcrumbs>
            </Header.LeftItem>
            <Header.RightItem>
              {undoable && !isPhone && (
                <IconButton
                  variant="ghost"
                  size="md"
                  aria-label={t("planning.undo.action_of", { action: t(`planning.undo.actions.${undoable.action}`) })}
                  icon={<Icon icon={UndoOutline} />}
                  onClick={() => void changes.undo(undoable.id)}
                />
              )}
              {!isPhone && (
                <IconButton
                  variant="ghost"
                  size="md"
                  aria-label={t("planning.download")}
                  icon={<Icon icon={DownloadOutline} />}
                  disabled={!plan || isEmpty}
                  onClick={handleDownload}
                />
              )}
              <NotPlannedButton workspaceSlug={workspaceSlug} onClick={() => setIsNotPlannedOpen(true)} />
              {canBookAnyone && !isPhone && (
                <Button
                  variant="primary"
                  size="md"
                  stretch="auto"
                  label={t("planning.book.action")}
                  onClick={() => openNew(null)}
                />
              )}
            </Header.RightItem>
          </Header>
        }
      />
      <ContentWrapper>
        <div className="relative flex h-full min-h-0 flex-col">
          {isPhone && !(error && !plan) ? (
            <PhonePlan
              workspaceSlug={workspaceSlug}
              plan={plan}
              rows={rows}
              view={view}
              startsOn={startsOn}
              canBook={canBookAnyone}
              hint={hint}
              picked={picked}
              onChange={setView}
              onPick={(booking) => handlePick(booking, null)}
              onOpenBooking={openBooking}
              onOpenRow={setRowId}
              onBook={() => openNew(null)}
            />
          ) : (
            <>
              {!isPhone && (
                <PlanToolbar
                  workspaceSlug={workspaceSlug}
                  plan={plan}
                  view={view}
                  startsOn={startsOn}
                  changes={changes}
                  onChange={setView}
                  onOpenSettings={() => setOpen({ kind: "settings" })}
                />
              )}
              {hint && (!isEmpty || needsProject) && (
                <div className="shrink-0 border-b border-subtle bg-layer-1 px-page-x py-2 text-body-xs-regular text-secondary">
                  {hint}
                </div>
              )}
              {renderBoard()}
            </>
          )}
          {pickedBookings.length > 0 && (
            <SelectionBar
              workspaceSlug={workspaceSlug}
              count={pickedBookings.length}
              onMove={() => setOpen({ kind: "move" })}
              onHandOver={canHandOver ? () => setOpen({ kind: "hand_over" }) : undefined}
              onDelete={() => {
                const [only] = pickedBookings;
                if (pickedBookings.length === 1 && only) {
                  clearPicks();
                  void deleteOne(only);
                } else setOpen({ kind: "delete" });
              }}
              onClear={clearPicks}
            />
          )}
        </div>
      </ContentWrapper>
      {plan && (
        <>
          <BookingDialog
            workspaceSlug={workspaceSlug}
            plan={plan}
            form={open?.kind === "booking" ? open.form : null}
            changes={changes}
            defaultDay={today() >= plan.first && today() <= addDays(plan.first, plan.days - 1) ? today() : plan.first}
            onClose={close}
            onDelete={(booking) => void deleteOne(booking)}
            onPick={(booking) => handlePick(booking, null)}
          />
          <NotPlannedPanel
            isOpen={isNotPlannedOpen}
            workspaceSlug={workspaceSlug}
            plan={plan}
            onBook={({ project_id, line_id }) => openNew({ project_id: project_id ?? undefined, service_id: line_id })}
            onClose={() => setIsNotPlannedOpen(false)}
          />
          <PersonPanel
            workspaceSlug={workspaceSlug}
            plan={plan}
            rowId={rowId}
            readerId={reader?.id}
            isAdmin={isAdmin}
            onClose={() => setRowId(null)}
            onOpenBooking={openBooking}
            onCopyWeek={(id, firstDay) => void handleCopyWeek(id, firstDay)}
            onGive={(placeholder) => setOpen({ kind: "give", placeholder })}
            onEdit={(placeholder) => setOpen({ kind: "placeholder", placeholder })}
            onDelete={askDeletePlaceholder}
          />
          <MoveDialog isOpen={open?.kind === "move"} onSave={handleMoveMany} onClose={close} />
          <HandOverDialog
            isOpen={open?.kind === "hand_over"}
            title={t("planning.change.hand_over")}
            options={[...staying, ...plan.placeholders].map(toOption)}
            onSave={handleHandOver}
            onClose={close}
          />
          <HandOverDialog
            isOpen={open?.kind === "give"}
            title={t("planning.placeholder.give")}
            about={
              open?.kind === "give" ? t("planning.placeholder.give_about", { name: open.placeholder.name }) : undefined
            }
            options={staying.map(toOption)}
            onSave={async (to) => open?.kind === "give" && handleGive(open.placeholder, to)}
            onClose={close}
          />
          <ConfirmDialog
            isOpen={open?.kind === "delete"}
            title={t("planning.change.delete_many", { count: pickedBookings.length })}
            content={t("planning.change.delete_about")}
            primaryButtonText={{ loading: t("planning.change.delete"), default: t("planning.change.delete") }}
            secondaryButtonText={t("client_portal.common.cancel")}
            isSubmitting={isDeleting}
            handleClose={close}
            handleSubmit={handleDeleteMany}
          />
          <PlaceholderDialog
            workspaceSlug={workspaceSlug}
            isOpen={open?.kind === "placeholder"}
            placeholder={open?.kind === "placeholder" ? open.placeholder : null}
            changes={changes}
            onClose={close}
          />
          <ConfirmDialog
            isOpen={open?.kind === "delete_placeholder"}
            title={t("planning.placeholder.delete_title", {
              name: open?.kind === "delete_placeholder" ? open.placeholder.name : "",
            })}
            content={
              open?.kind === "delete_placeholder" && open.count > 0
                ? t("planning.placeholder.delete_with", { count: open.count })
                : t("planning.placeholder.delete_empty")
            }
            primaryButtonText={{ loading: t("delete"), default: t("delete") }}
            secondaryButtonText={t("client_portal.common.cancel")}
            isSubmitting={isDeleting}
            handleClose={close}
            handleSubmit={() =>
              open?.kind === "delete_placeholder" ? handleDeletePlaceholder(open.placeholder, open.count) : undefined
            }
          />
          <SettingsDialog
            workspaceSlug={workspaceSlug}
            isOpen={open?.kind === "settings"}
            settings={plan.settings}
            changes={changes}
            onClose={close}
          />
        </>
      )}
      {questions}
    </>
  );
});
