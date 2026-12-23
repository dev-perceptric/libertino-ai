/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { RefObject } from "react";
// plane imports
import type { TBooking } from "@plane/types";
import type { TDragKind } from "@plane/utils";
import { dragDays } from "@plane/utils";
// hooks
import { useAutoScroller } from "@/hooks/use-auto-scroller";
// local imports
import type { TDayTarget } from "./day-details";
import { getRowId, HEADER_HEIGHT, LANE_HEIGHT, NAME_WIDTH } from "./helper";
import type { TPlanRow } from "./use-plan-rows";

/** Below this many pixels it's a click. */
const DRAG_AFTER = 4;
const MOUSE_BUTTON = 0;
const GHOST_BORDERS = 4;

export type TBookingMove = { booking: TBooking; first_day: string; last_day: string; rowId: string };

type TSpot = { row: HTMLElement; key: string; at: number };

type TDrag = {
  x: number;
  y: number;
  start: TSpot;
  hasStarted: boolean;
  /** Without a booking, it picks days. */
  held: { booking: TBooking; kind: TDragKind; row: TPlanRow } | null;
};

type TMove = TBookingMove & { row: string };

type TOptions = {
  scrollRef: RefObject<HTMLDivElement | null>;
  gridRef: RefObject<HTMLDivElement | null>;
  /** Follows the pointer over the board. It's moved directly, so nothing has to be drawn again. */
  ghostRef: RefObject<HTMLDivElement | null>;
  isDragging: RefObject<boolean>;
  isEnabled: boolean;
  columns: number;
  stripHeight: number;
  getRow: (key: string) => TPlanRow | undefined;
  getBooking: (id: string) => TBooking | undefined;
  /** Whether the reader can book on this row. */
  canPick: (row: TPlanRow) => boolean;
  /** Whether the booking can go to this row. */
  canDrop: (booking: TBooking, from: TPlanRow, to: TPlanRow) => boolean;
  describe: (what: { target: TDayTarget } | { move: TBookingMove }) => string;
  onPick: (target: TDayTarget) => void;
  /** Hears about every new place while dragging, and null when it's over. */
  onHover: (move: TBookingMove | null) => void;
  onMove: (move: TBookingMove) => void;
};

const clamp = (value: number, most: number) => Math.min(Math.max(value, 0), most);

/**
 * Dragging over free days picks them, and dragging a booking or one of its ends moves it. There's one set of listeners
 * for the whole board. With a finger you scroll, so touch never drags.
 */
export const useBoardDrag = (options: TOptions) => {
  // states
  const [isActive, setIsActive] = useState(false);
  // refs
  const latest = useRef(options);
  useLayoutEffect(() => {
    latest.current = options;
  }, [options]);
  const wasDragged = useRef(false);

  useAutoScroller(options.scrollRef, isActive, NAME_WIDTH, HEADER_HEIGHT);

  const { scrollRef, isEnabled } = options;

  useEffect(() => {
    const box = scrollRef.current;
    if (!box || !isEnabled) return;
    let drag: TDrag | null = null;
    let move: TMove | null = null;
    let target: TDayTarget | null = null;
    let pointer = { x: 0, y: 0 };

    const getSpot = (x: number, y: number): TSpot | null => {
      const row = document.elementFromPoint(x, y)?.closest<HTMLElement>("[data-row]") ?? null;
      return row && box.contains(row) ? { row, key: row.dataset.row ?? "", at: getColumn(row, x) } : null;
    };

    const getColumn = (row: HTMLElement, x: number) => {
      const track = row.querySelector("[data-track]")?.getBoundingClientRect();
      const { columns } = latest.current;
      return track ? clamp(Math.floor(((x - track.left) / track.width) * columns), columns - 1) : 0;
    };

    const placeGhost = (row: HTMLElement, first: number, last: number, top: number, height: number, text: string) => {
      const { ghostRef, gridRef } = latest.current;
      const ghost = ghostRef.current;
      const grid = gridRef.current;
      if (!ghost || !grid) return;
      const y = row.getBoundingClientRect().top - grid.getBoundingClientRect().top + top;
      ghost.style.transform = `translate(calc(var(--name) + var(--col) * ${first}), ${y}px)`;
      ghost.style.width = `calc(var(--col) * ${last - first + 1})`;
      ghost.style.height = `${height}px`;
      ghost.style.lineHeight = `${height - GHOST_BORDERS}px`;
      ghost.hidden = false;
      ghost.textContent = text;
    };

    const follow = () => {
      if (!drag) return;
      const { getRow, canDrop, describe, onHover, stripHeight, columns } = latest.current;
      const spot = getSpot(pointer.x, pointer.y);
      const at = spot?.at ?? getColumn(drag.start.row, pointer.x);
      if (!drag.held) {
        const first = Math.min(drag.start.at, at);
        const last = Math.max(drag.start.at, at);
        if (target?.first === first && target.last === last) return;
        target = { row: drag.start.key, first, last };
        placeGhost(drag.start.row, first, last, 0, drag.start.row.offsetHeight - 1, describe({ target }));
        return;
      }
      const { booking, kind, row } = drag.held;
      const over = kind === "move" && spot ? getRow(spot.key) : undefined;
      const goal = over && (over.key === row.key || canDrop(booking, row, over)) ? over : undefined;
      const goalKey = goal?.key ?? (kind === "move" && move ? move.row : row.key);
      const days = dragDays(kind, booking, at - drag.start.at);
      const rowId = getRow(goalKey)?.id ?? getRowId(booking);
      if (move?.row === goalKey && move.first_day === days.first_day && move.last_day === days.last_day) return;
      move = { booking, ...days, rowId, row: goalKey };
      const shift = at - drag.start.at;
      const from = booking.from + (kind === "end" ? 0 : shift);
      const until = booking.from + booking.hours.length - 1 + (kind === "start" ? 0 : shift);
      const element =
        goalKey === drag.start.key ? drag.start.row : box.querySelector<HTMLElement>(`[data-row="${goalKey}"]`);
      if (element) {
        const lane = row.bars.find(({ key }) => key === booking.id)?.lane ?? 0;
        const top = stripHeight + (goalKey === row.key ? lane * LANE_HEIGHT : 0) + 1;
        const first = clamp(kind === "start" ? Math.min(from, until) : from, columns - 1);
        const last = clamp(kind === "end" ? Math.max(from, until) : until, columns - 1);
        placeGhost(element, first, Math.max(first, last), top, LANE_HEIGHT - 3, describe({ move }));
      }
      onHover(move);
    };

    const stop = () => {
      window.removeEventListener("pointermove", handleMove);
      window.removeEventListener("pointerup", handleUp);
      window.removeEventListener("pointercancel", cancel);
      window.removeEventListener("keydown", handleKey, true);
      box.removeEventListener("scroll", follow);
      const { ghostRef, isDragging, onHover } = latest.current;
      if (ghostRef.current) ghostRef.current.hidden = true;
      if (drag?.held && move) onHover(null);
      if (drag?.hasStarted) {
        // A click comes right after letting go, and it isn't one
        wasDragged.current = true;
        setTimeout(() => (wasDragged.current = false));
      }
      isDragging.current = false;
      drag = null;
      move = null;
      target = null;
      setIsActive(false);
    };

    const cancel = () => stop();

    const handleKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      stop();
    };

    const handleMove = (event: PointerEvent) => {
      if (!drag) return;
      pointer = { x: event.clientX, y: event.clientY };
      if (!drag.hasStarted) {
        if (Math.hypot(pointer.x - drag.x, pointer.y - drag.y) < DRAG_AFTER) return;
        drag.hasStarted = true;
        latest.current.isDragging.current = true;
        setIsActive(true);
      }
      follow();
    };

    const handleUp = () => {
      const moved = move;
      const picked = target;
      stop();
      const { onMove, onPick, ghostRef } = latest.current;
      if (picked) {
        // The picked days stay lit up until there's a project for them
        if (ghostRef.current) ghostRef.current.hidden = false;
        onPick(picked);
      }
      if (!moved) return;
      const { booking, first_day, last_day, rowId } = moved;
      if (first_day !== booking.first_day || last_day !== booking.last_day || rowId !== getRowId(booking))
        onMove({ booking, first_day, last_day, rowId });
    };

    const handleDown = (event: PointerEvent) => {
      const { target: element } = event;
      if (event.pointerType === "touch" || event.button !== MOUSE_BUTTON || !(element instanceof Element)) return;
      if (event.ctrlKey || event.metaKey || event.shiftKey || !element.closest("[data-track]")) return;
      const { getRow, getBooking, canPick } = latest.current;
      const start = getSpot(event.clientX, event.clientY);
      const row = start && getRow(start.key);
      if (!start || !row) return;
      const bar = element.closest<HTMLElement>("[data-bar]");
      const booking = bar ? getBooking(bar.dataset.bar ?? "") : undefined;
      if (bar ? !booking?.can_change : !canPick(row)) return;
      const edge = element.closest<HTMLElement>("[data-edge]")?.dataset.edge;
      const kind: TDragKind = edge === "start" || edge === "end" ? edge : "move";
      drag = {
        x: event.clientX,
        y: event.clientY,
        start,
        hasStarted: false,
        held: booking ? { booking, kind, row } : null,
      };
      window.addEventListener("pointermove", handleMove);
      window.addEventListener("pointerup", handleUp);
      window.addEventListener("pointercancel", cancel);
      window.addEventListener("keydown", handleKey, true);
      box.addEventListener("scroll", follow, { passive: true });
    };

    box.addEventListener("pointerdown", handleDown);
    return () => {
      stop();
      box.removeEventListener("pointerdown", handleDown);
    };
  }, [scrollRef, isEnabled]);

  /** True right after a drag, for the click that the browser sends then. */
  return { wasDragged };
};
