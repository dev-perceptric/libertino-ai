import { expect, it } from 'vitest';
import { dayOf, daysShown, usedByDay } from './calendar';

it('shows whole weeks around a month', () => {
  const january = daysShown(2027, 0);
  expect([dayOf(january[0]!), dayOf(january.at(-1)!), january.length]).toEqual(['2026-12-27', '2027-02-06', 42]);
  // February 2026 is exactly four weeks from a Sunday.
  expect(daysShown(2026, 1)).toHaveLength(28);
  expect(daysShown(2026, 12).map(dayOf)).toEqual(january.map(dayOf));
});

it('adds the hours up into days, and keeps the quiet ones', () => {
  const at = (day: number, hour: number) => new Date(2026, 11, day, hour).toISOString();
  const days = usedByDay([{ at: at(26, 0), credits: 5 }, { at: at(26, 23), credits: 7 }, { at: at(28, 1), credits: 2 }, { at: at(1, 1), credits: 99 }], 3, new Date(2026, 11, 28, 12));
  expect(days.map((d) => [dayOf(d.day), d.credits])).toEqual([['2026-12-26', 12], ['2026-12-27', 0], ['2026-12-28', 2]]);
});
