/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { EmptyStateCompact } from "../compact-empty-state";
import { EmptyStateDetailed } from "../detailed-empty-state";
import type { EmptyStateAssetKey } from "./figure-by-asset";
import { FIGURE_BY_ASSET } from "./figure-by-asset";

const KEYS = Object.keys(FIGURE_BY_ASSET) as EmptyStateAssetKey[];

beforeAll(() => {
  vi.stubGlobal("matchMedia", () => ({
    matches: false,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  }));
  vi.stubGlobal(
    "IntersectionObserver",
    class {
      observe = () => undefined;
      unobserve = () => undefined;
      disconnect = () => undefined;
    }
  );
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.doUnmock("./drawn");
});

describe("empty state figures", () => {
  it.each(KEYS)("draws %s", async (assetKey) => {
    const { container, unmount } = render(<EmptyStateDetailed assetKey={assetKey} title="Nothing here" />);
    await waitFor(() => expect(container.querySelectorAll("svg path").length).toBeGreaterThan(3));
    const paths = [...container.querySelectorAll("svg path")].map((path) => path.getAttribute("d") ?? "");
    expect(paths.filter((d) => d.includes("NaN"))).toEqual([]);
    unmount();
    expect(container.innerHTML).toBe("");
  });

  it("is skipped by assistive technology and the Tab key", async () => {
    const { container } = render(
      <EmptyStateCompact assetKey="note" title="No notes" actions={[{ label: "Add one" }]} />
    );
    await waitFor(() => expect(container.querySelector("svg")).not.toBeNull());
    expect(container.querySelector("[aria-hidden] svg")).not.toBeNull();
    await userEvent.setup().tab();
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Add one" }));
  });

  it("swaps the drawing when what's missing changes", async () => {
    const { container, rerender } = render(<EmptyStateCompact assetKey="invoice" title="Nothing" />);
    await waitFor(() => expect(container.querySelector('[data-hairline="envelope"]')).not.toBeNull());
    rerender(<EmptyStateCompact assetKey="search" title="Nothing" />);
    await waitFor(() => expect(container.querySelector('[data-hairline="loupe"]')).not.toBeNull());
    expect(container.querySelectorAll("[data-hairline]")).toHaveLength(1);
  });

  it("plays by itself, and rests after a while or once someone clicks elsewhere", async () => {
    const setPlaying = vi.fn();
    vi.resetModules();
    vi.doMock("./drawn", () => ({ mountDrawnFigure: () => ({ setPlaying, remove: () => undefined }) }));
    const { EmptyStateCompact: Fresh } = await import("../compact-empty-state");
    vi.useFakeTimers();

    const { unmount } = render(<Fresh assetKey="page" title="No pages" />);
    await vi.waitFor(() => expect(setPlaying).toHaveBeenLastCalledWith(true));
    vi.advanceTimersByTime(12_000);
    expect(setPlaying).toHaveBeenLastCalledWith(false);
    unmount();

    render(<Fresh assetKey="page" title="No pages" />);
    await vi.waitFor(() => expect(setPlaying).toHaveBeenLastCalledWith(true));
    document.body.dispatchEvent(new Event("pointerdown", { bubbles: true }));
    expect(setPlaying).toHaveBeenLastCalledWith(false);
  });

  it("keeps the text and actions when a drawing fails to load", async () => {
    const report = vi.spyOn(console, "error").mockImplementation(() => undefined);
    vi.resetModules();
    vi.doMock("./drawn", () => {
      throw new Error("Chunk request failed");
    });
    const { EmptyStateCompact: Fresh } = await import("../compact-empty-state");
    const onClick = vi.fn();
    render(<Fresh assetKey="page" title="No pages" actions={[{ label: "Create page", onClick }]} />);
    await waitFor(() => expect(report).toHaveBeenCalledOnce());
    await userEvent.setup().click(screen.getByRole("button", { name: "Create page" }));
    expect(onClick).toHaveBeenCalledOnce();
    expect(screen.getByText("No pages")).toBeDefined();
  });
});
