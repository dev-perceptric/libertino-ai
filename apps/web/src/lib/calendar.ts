// Days as the person's own clock has them.

const DAYS_PER_WEEK = 7;

export const dayOf = (at: Date): string => `${at.getFullYear()}-${String(at.getMonth() + 1).padStart(2, '0')}-${String(at.getDate()).padStart(2, '0')}`;

// The whole weeks a month touches, from Sunday. `month` can run past December or below January.
export const daysShown = (year: number, month: number): Date[] => {
  const first = new Date(year, month, 1);
  const lead = first.getDay();
  const length = new Date(year, month + 1, 0).getDate();
  const cells = Math.ceil((lead + length) / DAYS_PER_WEEK) * DAYS_PER_WEEK;
  return Array.from({ length: cells }, (_, i) => new Date(year, month, 1 - lead + i));
};

export type UsedDay = { day: Date; credits: number };

// The last `days` days up to today, the quiet ones included.
export const usedByDay = (used: { at: string; credits: number }[], days: number, now: Date): UsedDay[] => {
  const sums = new Map<string, number>();
  for (const { at, credits } of used) {
    const key = dayOf(new Date(at));
    sums.set(key, (sums.get(key) ?? 0) + credits);
  }
  return Array.from({ length: days }, (_, i) => {
    const day = new Date(now.getFullYear(), now.getMonth(), now.getDate() - (days - 1 - i));
    return { day, credits: sums.get(dayOf(day)) ?? 0 };
  });
};

export const shortDay = (day: Date): string => day.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
export const longDay = (day: Date): string => day.toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' });
export const clockTime = (iso: string): string => new Date(iso).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
export const dayAndTime = (iso: string): string => new Date(iso).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', ...(new Date(iso).getFullYear() === new Date().getFullYear() ? {} : { year: 'numeric' }) });
