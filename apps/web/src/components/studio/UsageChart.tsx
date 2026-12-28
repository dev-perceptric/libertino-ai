'use client';
import { useState } from 'react';
import { shortDay, type UsedDay } from '@/lib/calendar';
import { count } from '@/lib/numbers';

const STEPS = [1, 2, 5];
// The next round number up, so the line at the top of the chart reads well.
const roundUp = (n: number): number => {
  const ten = 10 ** Math.floor(Math.log10(n));
  return (STEPS.find((s) => s * ten >= n) ?? 10) * ten;
};

// Credits used each day, one bar a day. Pointing at a day shows its number above the chart.
export function UsageChart({ days }: { days: UsedDay[] }) {
  const [at, setAt] = useState<number | null>(null);
  const most = Math.max(...days.map((d) => d.credits));
  const total = days.reduce((n, d) => n + d.credits, 0);
  const shown = at === null ? null : days[at]!;
  if (most === 0) return <p className="chart-empty">You haven’t used any credits in the last {days.length} days.</p>;
  const top = roundUp(most);
  const labels = [0, Math.floor(days.length / 2), days.length - 1];
  return (
    <div className="chart">
      <p className="chart-said"><b>{count(shown ? shown.credits : total)}</b> credits {shown ? `on ${shortDay(shown.day)}` : `in the last ${days.length} days`}</p>
      <div className="chart-plot">
        <span className="chart-line" style={{ bottom: '100%' }}><i>{count(top)}</i></span>
        {top > 1 ? <span className="chart-line" style={{ bottom: '50%' }}><i>{count(top / 2)}</i></span> : null}
        <div className="chart-bars" role="img" aria-label={`Credits used each day. The most in one day was ${count(most)}.`} onPointerLeave={() => setAt(null)}>
          {days.map((d, i) => (
            <span key={d.day.getTime()} data-at={i === at || undefined} onPointerEnter={() => setAt(i)} onPointerDown={() => setAt(i)}>
              <i style={{ height: `${(d.credits / top) * 100}%` }} />
            </span>
          ))}
        </div>
      </div>
      <p className="chart-days" aria-hidden="true">{labels.map((i) => <span key={i}>{shortDay(days[i]!.day)}</span>)}</p>
    </div>
  );
}
