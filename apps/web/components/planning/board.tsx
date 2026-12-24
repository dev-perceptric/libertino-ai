/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useLayoutEffect, useMemo, useRef, useState } from "react";
import type { CSSProperties, KeyboardEvent, MouseEvent, PointerEvent, ReactNode, RefObject } from "react";
// plane imports
import { useTranslation } from "@plane/i18n";
import type { TBooking, TPlan, TPlanProject, TProjectBar } from "@plane/types";
import { addDays, canBookOn, getDayLoads, getFill, guessBooking, previewHours, sumLoads } from "@plane/utils";
// components
import RenderIfVisible from "@/components/core/render-if-visible-HOC";
import { useBarDetails } from "@/components/left-to-plan/project-bar";
import { today, useDuration } from "@/components/time-tracking/helper";
// local imports
import { useBalanceText } from "./balance";
import { BoardHeader } from "./board-header";
import type { TDayDetailsHandle, TDayTarget } from "./day-details";
import { DayDetails } from "./day-details";
import { getCellId } from "./fill-cells";
import {
  DAYS_IN_WEEK,
  findRow,
  getBookableProjects,
  getPlanDays,
  getRowId,
  MIN_COLUMN_WIDTHS,
  NAME_WIDTH,
  SIX_MONTHS,
  STRIP_HEIGHTS,
  usePlanText,
} from "./helper";
import type { TRowMarks } from "./person-row";
import { getRowHeight, PersonRow } from "./person-row";
import { PROJECT_HEIGHT, ProjectRow, useProjectDates } from "./project-rows";
import type { TQuickBook } from "./quick-book";
import { QuickBook } from "./quick-book";
import { TEAM_ROW, TeamRow } from "./team-row";
import type { TBookingMove } from "./use-board-drag";
import { useBoardDrag } from "./use-board-drag";
import type { TPlanGroup, TPlanRow, TPlanRows } from "./use-plan-rows";
import type { TPlanViewState } from "./use-plan-view";

export type TNewBooking = { rowId: string; first_day: string; last_day: string; project_id?: string };

type Props = {
  plan: TPlan;
  view: TPlanViewState;
  rows: TPlanRows;
  /** What's left of the hours that were sold, by project. */
  bars: Readonly<Record<string, TProjectBar>> | undefined;
  readerId: string | undefined;
  /** The plan waits for this before it shows changes of others. */
  isDragging: RefObject<boolean>;
  picked: ReadonlySet<string>;
  foldedProjects: ReadonlySet<string>;
  onFold: (projectId: string) => void;
  onOpenWeek: (day: string) => void;
  onOpenRow: (rowId: string) => void;
  onOpenBooking: (booking: TBooking) => void;
  /** Saves a booking for full days. */
  onBook: (booking: TNewBooking & { project_id: string }) => void;
  /** Opens the dialog with everything filled in that's known. */
  onBookMore: (booking: TNewBooking) => void;
  onMove: (move: TBookingMove) => void;
  /** Picks or drops a booking. With `row`, everything up to it. */
  onPick: (booking: TBooking, row: TPlanRow | null) => void;
  /** Below the last row. */
  children?: ReactNode;
};

type TItem =
  | { kind: "team"; key: string }
  | { kind: "project"; key: string; group: TPlanGroup }
  | { kind: "row"; key: string; row: TPlanRow };

/** Where the keyboard is: a row, and a column with -1 for the names. */
type TCursor = { row: string; at: number; from: number };

const HOVER_AFTER = 150;
/** The rows that are drawn at once, before the board knows which ones are in sight. */
const FIRST_ROWS = 16;
const NAMES = -1;
const PAGE = 10;

const STEPS_OF_KEYS: Readonly<Record<string, readonly [rows: number, columns: number]>> = {
  ArrowUp: [-1, 0],
  ArrowDown: [1, 0],
  ArrowLeft: [0, -1],
  ArrowRight: [0, 1],
  PageUp: [-PAGE, 0],
  PageDown: [PAGE, 0],
  Home: [0, Number.NEGATIVE_INFINITY],
  End: [0, Number.POSITIVE_INFINITY],
};

const clamp = (value: number, least: number, most: number) => Math.min(Math.max(value, least), most);

const NO_MARKS: TRowMarks = { chosen: "" };

/** Who works on what: a line per person, a column per day. */
export function Board(props: Props) {
  const { plan, view, rows, bars, readerId, isDragging, picked, foldedProjects, children } = props;
  const { onFold, onOpenWeek, onOpenRow, onOpenBooking, onBook, onBookMore, onMove, onPick } = props;
  // states
  const [cursor, setCursor] = useState<TCursor | null>(null);
  const [hover, setHover] = useState<TBookingMove | null>(null);
  const [quickBook, setQuickBook] = useState<TQuickBook | null>(null);
  // refs
  const scrollRef = useRef<HTMLDivElement>(null);
  const gridRef = useRef<HTMLDivElement>(null);
  const ghostRef = useRef<HTMLDivElement>(null);
  const detailsRef = useRef<TDayDetailsHandle>(null);
  const hoverTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const hoveredCell = useRef<string | null>(null);
  // hooks
  const { t } = useTranslation();
  const text = usePlanText();
  const formatDuration = useDuration();
  const getBalanceText = useBalanceText();
  const getProjectDates = useProjectDates(text);
  const getBarDetails = useBarDetails();
  // derived values
  const { span } = view;
  const isByWeek = span === SIX_MONTHS;
  const daysInColumn = isByWeek ? DAYS_IN_WEEK : 1;
  const columns = plan.days / daysInColumn;
  const days = useMemo(() => getPlanDays(plan.first, plan.days), [plan.first, plan.days]);
  const projects = useMemo(
    () => new Map<string, TPlanProject>(plan.projects.map((project) => [project.id, project])),
    [plan.projects]
  );
  const items = useMemo((): TItem[] => {
    const toItem = (row: TPlanRow): TItem => ({ kind: "row", key: row.key, row });
    const below = rows.groups
      ? rows.groups.flatMap((group): TItem[] => [
          { kind: "project", key: group.project.id, group },
          ...(foldedProjects.has(group.project.id) ? [] : group.rows.map(toItem)),
        ])
      : rows.rows.map(toItem);
    return [{ kind: "team", key: TEAM_ROW }, ...below];
  }, [rows, foldedProjects]);
  const itemOf = useMemo(() => new Map(items.map((item, place) => [item.key, { item, place }])), [items]);

  const getRow = (key: string) => {
    const item = itemOf.get(key)?.item;
    return item?.kind === "row" ? item.row : undefined;
  };
  const getBooking = (id: string) => plan.bookings.find((booking) => booking.id === id);
  const canPick = (row: TPlanRow) => !isByWeek && !row.person?.has_left && canBookOn(plan, row.id, readerId);
  const canDrop = (booking: TBooking, from: TPlanRow, to: TPlanRow) => {
    const project = projects.get(booking.project_id);
    return Boolean(
      from.projectId === to.projectId &&
      !to.person?.has_left &&
      project?.can_book &&
      (!project.only_self || to.id === readerId)
    );
  };
  const toDays = ({ first, last }: TDayTarget) => ({
    first_day: addDays(plan.first, first),
    last_day: addDays(plan.first, last),
  });

  /** "Jan 4 – 8, 40h" for days someone would work all of. */
  const describeDays = (target: TDayTarget) => {
    const { first_day, last_day } = toDays(target);
    const row = getRow(target.row);
    const room = row?.hasRoom ? row.loads.slice(target.first, target.last + 1).map((load) => load.room) : [];
    const minutes = previewHours({ divide: "full", minutes: null }, room).reduce((sum, day) => sum + day, 0);
    const range = text.formatRange(first_day, last_day);
    return minutes ? `${range}, ${formatDuration(minutes)}` : range;
  };

  const openQuickBook = (target: TDayTarget, anchor: Element | null) => {
    const row = getRow(target.row);
    if (row && anchor) setQuickBook({ row, ...toDays(target), label: describeDays(target), anchor });
  };
  /** Only the cell the keyboard is on stays, without the days picked next to it. */
  const stopPicking = () => setCursor((current) => current && { ...current, from: current.at });
  const closeQuickBook = () => {
    setQuickBook(null);
    stopPicking();
    if (ghostRef.current) ghostRef.current.hidden = true;
    gridRef.current?.focus({ preventScroll: true });
  };

  const { wasDragged } = useBoardDrag({
    scrollRef,
    gridRef,
    ghostRef,
    isDragging,
    isEnabled: !isByWeek,
    first: plan.first,
    columns,
    stripHeight: STRIP_HEIGHTS[span],
    getRow,
    getBooking,
    canPick,
    canDrop,
    describe: (what) => {
      if ("target" in what) return describeDays(what.target);
      const { first_day, last_day } = what.move;
      return text.formatRange(first_day, last_day);
    },
    onStart: () => {
      // The details would cover the days it's dragged over
      clearTimeout(hoverTimer.current);
      detailsRef.current?.close();
    },
    onPick: (target) => openQuickBook(target, ghostRef.current),
    onHover: setHover,
    onMove,
  });

  // The hours of the row it comes from and the row it would go to, as if it were dropped now
  const previews = useMemo(() => {
    if (!hover) return null;
    const { booking, first_day, last_day, rowId } = hover;
    const guess = guessBooking(plan, booking, {
      first_day,
      last_day,
      ...(plan.people.some(({ id }) => id === rowId)
        ? { user_id: rowId, placeholder_id: null }
        : { user_id: null, placeholder_id: rowId }),
    });
    return new Map(
      [getRowId(booking), rowId].map((id) => {
        const source = findRow(plan, id);
        const others = plan.bookings.filter((other) => getRowId(other) === id && other.id !== booking.id);
        const bookings = id === rowId ? [...others, guess] : others;
        return [id, source && getDayLoads({ ...source, room: source.room ?? days.map(() => 0) }, bookings)];
      })
    );
  }, [hover, plan, days]);

  // Written as a number: with a width that follows the box in CSS, the browser measures every row after each change
  useLayoutEffect(() => {
    const box = scrollRef.current;
    if (!box) return;
    const fit = () => {
      const width = Math.max(MIN_COLUMN_WIDTHS[span], (box.clientWidth - NAME_WIDTH) / columns);
      gridRef.current?.style.setProperty("--col", `${width}px`);
    };
    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(box);
    return () => observer.disconnect();
  }, [span, columns]);

  const getDetails = (key: string) => {
    if (key === TEAM_ROW)
      return {
        name: view.person_ids.length ? t("planning.team_some", { count: rows.people }) : t("planning.team"),
        row: null,
        loads: rows.team,
        placeholders: rows.placeholders,
      };
    const row = getRow(key);
    return row && { name: row.name, row, loads: row.loads, placeholders: [] };
  };

  const toTarget = ({ row, at, from }: TCursor): TDayTarget => ({
    row,
    first: Math.min(at, from) * daysInColumn,
    last: (Math.max(at, from) + 1) * daysInColumn - 1,
  });

  const showDetails = (target: TDayTarget, isPinned: boolean) => {
    const cell = document.getElementById(getCellId(target.row, Math.floor(target.last / daysInColumn)));
    if (cell) detailsRef.current?.show(target, cell, isPinned);
  };

  /** The row and the column under the pointer. */
  const findCell = (event: MouseEvent | PointerEvent): { row: string; at: number } | null => {
    if (!(event.target instanceof Element)) return null;
    const row = event.target.closest<HTMLElement>("[data-row]");
    const track = event.target.closest<HTMLElement>("[data-track]")?.getBoundingClientRect();
    if (!row?.dataset.row || !track) return null;
    const at = Math.floor(((event.clientX - track.left) / track.width) * columns);
    return { row: row.dataset.row, at: clamp(at, 0, columns - 1) };
  };

  const handleClick = (event: MouseEvent) => {
    if (wasDragged.current || !(event.target instanceof Element)) return;
    const key = event.target.closest<HTMLElement>("[data-row]")?.dataset.row;
    const item = key ? itemOf.get(key)?.item : undefined;
    if (!item) return;
    const bar = event.target.closest<HTMLElement>("[data-bar]")?.dataset.bar;
    const booking = bar ? getBooking(bar) : undefined;
    if (booking && item.kind === "row") {
      const isMany = event.ctrlKey || event.metaKey;
      if (isMany || event.shiftKey) {
        if (booking.can_change) onPick(booking, event.shiftKey ? item.row : null);
      } else onOpenBooking(booking);
      return;
    }
    if (event.target.closest("[data-name]")) {
      openName(item);
      return;
    }
    const cell = findCell(event);
    if (!cell) return;
    setCursor({ ...cell, from: cell.at });
    openCell({ ...cell, from: cell.at });
  };

  const openName = (item: TItem) => {
    if (item.kind === "project") onFold(item.key);
    if (item.kind === "row") onOpenRow(item.row.id);
  };

  const openCell = (place: TCursor) => {
    const target = toTarget(place);
    if (isByWeek) onOpenWeek(addDays(plan.first, target.first));
    else showDetails(target, true);
  };

  const handlePointerMove = (event: PointerEvent) => {
    if (event.pointerType === "touch" || isDragging.current || quickBook) return;
    const isOnBar = event.target instanceof Element && event.target.closest("[data-bar]");
    const cell = isOnBar ? null : findCell(event);
    const name = cell && getCellId(cell.row, cell.at);
    if (name === hoveredCell.current) return;
    hoveredCell.current = name;
    clearTimeout(hoverTimer.current);
    if (!cell || event.buttons) {
      detailsRef.current?.leave();
      return;
    }
    hoverTimer.current = setTimeout(() => showDetails(toTarget({ ...cell, from: cell.at }), false), HOVER_AFTER);
  };

  const handlePointerLeave = () => {
    hoveredCell.current = null;
    clearTimeout(hoverTimer.current);
    detailsRef.current?.leave();
  };

  const moveCursor = (rowsBy: number, columnsBy: number, isPicking: boolean) => {
    const now = cursor ?? { row: TEAM_ROW, at: NAMES, from: NAMES };
    const place = clamp((itemOf.get(now.row)?.place ?? 0) + rowsBy, 0, items.length - 1);
    const item = items[place];
    if (!item) return;
    // A project has no cells of its own
    const most = item.kind === "project" ? NAMES : columns - 1;
    const at = clamp(now.at + columnsBy, isPicking ? 0 : NAMES, most);
    const next = { row: item.key, at, from: isPicking ? Math.max(0, now.from) : at };
    setCursor(next);
    reveal(place, item, at);
  };

  /** Scrolls so that the cell isn't behind the names, the days or the team. */
  const reveal = (place: number, item: TItem, at: number) => {
    const box = scrollRef.current;
    const slot = gridRef.current?.querySelector<HTMLElement>(`[data-slot="${CSS.escape(item.key)}"]`);
    if (!box) return;
    if (at >= 0) {
      const column = (gridRef.current?.offsetWidth ?? 0) - NAME_WIDTH;
      const left = (column / columns) * at;
      const right = left + column / columns;
      if (left < box.scrollLeft) box.scrollLeft = left;
      if (right > box.scrollLeft + box.clientWidth - NAME_WIDTH) box.scrollLeft = right - box.clientWidth + NAME_WIDTH;
    }
    if (!slot || !place) return;
    slot.scrollIntoView({ block: "nearest" });
  };

  const handleKeyDown = (event: KeyboardEvent) => {
    if (event.target !== gridRef.current) return;
    const step = STEPS_OF_KEYS[event.key];
    if (step) {
      event.preventDefault();
      moveCursor(step[0], step[1], event.shiftKey && !step[0]);
      return;
    }
    const item = cursor ? itemOf.get(cursor.row)?.item : undefined;
    if (!cursor || !item) return;
    if (event.key === "Escape") setCursor({ ...cursor, from: cursor.at });
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      if (cursor.at === NAMES) openName(item);
      else openCell(cursor);
    }
    const isBook = event.key.toLowerCase() === "b" && !event.ctrlKey && !event.metaKey && !event.altKey;
    if (isBook && cursor.at !== NAMES && item.kind === "row" && canPick(item.row)) {
      event.preventDefault();
      openQuickBook(toTarget(cursor), document.getElementById(getCellId(cursor.row, cursor.at)));
    }
  };

  /** What a screen reader says where the keyboard is. */
  const getActiveLabel = (item: TItem): string => {
    if (!cursor) return "";
    if (item.kind === "project") {
      const { project } = item.group;
      return [project.name, getProjectDates(project), ...getBarDetails(bars?.[project.id])].filter(Boolean).join(", ");
    }
    const about = getDetails(item.key);
    if (!about) return "";
    const last = addDays(plan.first, plan.days - 1);
    const balance = getBalanceText(item.kind === "team" ? [sumLoads(about.loads)] : about.loads);
    if (cursor.at === NAMES) return `${about.name}, ${balance}, ${text.formatRange(plan.first, last)}`;
    const { first, last: until } = toTarget({ ...cursor, from: cursor.at });
    const load = sumLoads(about.loads.slice(first, until + 1));
    const day = isByWeek
      ? t("planning.week_of", { date: text.formatDay(addDays(plan.first, first)) })
      : text.formatLongDay(addDays(plan.first, first));
    const booked = t("planning.day.booked", {
      booked: formatDuration(load.booked),
      room: formatDuration(load.room),
    });
    const state = getFill(load) === "off" ? t("planning.day.off") : `${booked}, ${getBalanceText([load])}`;
    return `${about.name}, ${day}, ${state}`;
  };

  const getMarks = (row: TPlanRow, item: TItem): TRowMarks => {
    const isActive = cursor?.row === row.key;
    const preview = previews?.get(row.id);
    const moving = hover && row.bars.some(({ key }) => key === hover.booking.id) ? hover.booking.id : undefined;
    const chosen = picked.size
      ? row.bars
          .filter(({ key }) => picked.has(key))
          .map(({ key }) => key)
          .join()
      : "";
    if (!isActive && !preview && !moving && !chosen) return NO_MARKS;
    const range = isActive && cursor.at >= 0 && cursor.at !== cursor.from ? toTarget(cursor) : undefined;
    return {
      active: isActive ? cursor.at : undefined,
      activeLabel: isActive ? getActiveLabel(item) : undefined,
      picked: range && { first: range.first / daysInColumn, last: (range.last + 1) / daysInColumn - 1 },
      chosen,
      moving,
      preview,
    };
  };

  const renderItem = (item: TItem, place: number) => {
    if (item.kind === "team") return null;
    const isActive = cursor?.row === item.key;
    const height = item.kind === "project" ? PROJECT_HEIGHT : getRowHeight(item.row.lanes, span);
    // The first two rows are the days and the team
    const index = place + 2;
    return (
      <div key={item.key} data-slot={item.key} className="scroll-mt-28 [contain:strict]" style={{ height }}>
        <RenderIfVisible
          root={scrollRef}
          defaultHeight={`${height}px`}
          defaultValue={place <= FIRST_ROWS}
          shouldRecordHeights={false}
          classNames="h-full"
          forceRender={isActive}
        >
          {item.kind === "project" ? (
            <ProjectRow
              group={item.group}
              index={index}
              first={plan.first}
              days={plan.days}
              span={span}
              isFolded={foldedProjects.has(item.key)}
              active={isActive ? cursor.at : undefined}
              activeLabel={isActive ? getActiveLabel(item) : undefined}
              text={text}
              bar={bars?.[item.group.project.id]}
            />
          ) : (
            <PersonRow
              {...getMarks(item.row, item)}
              row={item.row}
              index={index}
              first={plan.first}
              days={plan.days}
              span={span}
              projects={projects}
              text={text}
            />
          )}
        </RenderIfVisible>
      </div>
    );
  };

  const teamItem = items[0];
  const isTeamActive = cursor?.row === TEAM_ROW;

  return (
    <>
      <div
        ref={scrollRef}
        className="relative min-h-0 grow overflow-auto overscroll-x-contain"
        onPointerMove={handlePointerMove}
        onPointerLeave={handlePointerLeave}
      >
        {/* oxlint-disable-next-line jsx-a11y/no-noninteractive-tabindex */}
        <div
          ref={gridRef}
          role="grid"
          tabIndex={0}
          aria-label={t("planning.board", {
            first: text.formatDay(plan.first),
            last: text.formatDay(addDays(plan.first, plan.days - 1)),
          })}
          aria-describedby="plan-keys"
          aria-rowcount={items.length + 1}
          aria-colcount={columns + 1}
          aria-multiselectable="true"
          aria-activedescendant={cursor ? getCellId(cursor.row, cursor.at) : undefined}
          className="group/board relative outline-none select-none"
          style={
            {
              "--name": `${NAME_WIDTH}px`,
              // Counted here, so the browser doesn't have to measure every row to know it
              width: `calc(var(--name) + var(--col) * ${columns})`,
            } as CSSProperties
          }
          onClick={handleClick}
          onKeyDown={handleKeyDown}
          onFocus={() => setCursor((current) => current ?? { row: TEAM_ROW, at: NAMES, from: NAMES })}
        >
          <BoardHeader
            days={days}
            span={span}
            today={today()}
            label={t(view.by === "project" ? "planning.form.project" : "planning.fields.person")}
            text={text}
          />
          <TeamRow
            loads={rows.team}
            count={view.person_ids.length || rows.rows.some(({ shown }) => shown) ? rows.people : null}
            span={span}
            text={text}
            active={isTeamActive ? cursor.at : undefined}
            activeLabel={isTeamActive && teamItem ? getActiveLabel(teamItem) : undefined}
          />
          {items.map(renderItem)}
          <div
            ref={ghostRef}
            hidden
            aria-hidden="true"
            className="pointer-events-none absolute top-0 left-0 z-[1] truncate rounded-md border-2 border-accent-strong bg-accent-subtle px-2 text-center text-caption-md-medium text-accent-primary shadow-raised-200"
          />
        </div>
        <p id="plan-keys" className="sr-only">
          {t("planning.keys")}
        </p>
        <div className="sticky left-0 mt-px min-h-16 w-fit max-w-full">{children}</div>
      </div>
      <DayDetails
        ref={detailsRef}
        plan={plan}
        text={text}
        getDetails={getDetails}
        onBook={(target) => {
          const row = getRow(target.row);
          return row && canPick(row)
            ? () => {
                const cell = document.getElementById(getCellId(target.row, target.first));
                openQuickBook(target, cell);
              }
            : null;
        }}
        onOpenBooking={onOpenBooking}
        onClose={(isByKey) => {
          stopPicking();
          if (isByKey) gridRef.current?.focus({ preventScroll: true });
        }}
      />
      {quickBook && (
        <QuickBook
          picked={quickBook}
          projects={getBookableProjects(plan, [quickBook.row.id], readerId)}
          onPick={(project) => {
            const { row, first_day, last_day } = quickBook;
            closeQuickBook();
            onBook({ rowId: row.id, first_day, last_day, project_id: project.id });
          }}
          onMore={() => {
            const { row, first_day, last_day } = quickBook;
            closeQuickBook();
            onBookMore({ rowId: row.id, first_day, last_day, project_id: row.projectId ?? undefined });
          }}
          onClose={closeQuickBook}
        />
      )}
    </>
  );
}
