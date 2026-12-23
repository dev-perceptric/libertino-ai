/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
// local imports
import { DateRangeSelect } from "./date-range-select";

afterEach(cleanup);

const day = (number: number) => new Date(2027, 0, number);
const isOnDays = (from: number, to: number) => ({ from: day(from), to: day(to) });

const pick = async (value: { from: Date | null; to: Date | null }, clicks: RegExp[]) => {
  const user = userEvent.setup();
  const onChange = vi.fn();
  render(
    <DateRangeSelect
      variant="pill-sm"
      value={value}
      onChange={onChange}
      defaultMonth={day(1)}
      placeholder="Days"
      formatLabel={() => "Picked"}
    />
  );
  await user.click(screen.getByRole("button"));
  for (const name of clicks) {
    // oxlint-disable-next-line no-await-in-loop -- one click after the other
    await user.click(screen.getByRole("button", { name }));
  }
  return onChange;
};

describe("DateRangeSelect", () => {
  it("takes the first and the last day", async () => {
    const onChange = await pick({ from: null, to: null }, [/January 4th/, /January 8th/]);
    expect(onChange).toHaveBeenCalledExactlyOnceWith(isOnDays(4, 8));
  });

  it("starts again at the clicked day when there's a range already", async () => {
    const onChange = await pick(isOnDays(4, 8), [/January 18th/, /January 20th/]);
    expect(onChange).toHaveBeenCalledExactlyOnceWith(isOnDays(18, 20));
  });

  it("starts again on a day inside the range", async () => {
    const onChange = await pick(isOnDays(4, 8), [/January 6th/, /January 7th/]);
    expect(onChange).toHaveBeenCalledExactlyOnceWith(isOnDays(6, 7));
  });
});
