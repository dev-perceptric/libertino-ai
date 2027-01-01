'use client';
import { CREDITS_PER_DOLLAR, USAGE_DAYS, type CreditHistory, type CreditLine } from '@libertino/contracts';
import { useCallback, useEffect, useState } from 'react';
import { useStudioState } from '@/hooks/studioContext';
import { dayAndTime, usedByDay } from '@/lib/calendar';
import { count } from '@/lib/numbers';
import { getCreditHistory } from '@/lib/studioClient';
import { modelName, nameOf } from './names';
import { Stat } from './Stat';
import { TopUp } from './TopUp';
import { UsageChart } from './UsageChart';

const dollars = (credits: number) => (credits / CREDITS_PER_DOLLAR).toLocaleString('en-US', { style: 'currency', currency: 'USD' });
const WAYS = { card: 'Paid by card', crypto: 'Paid with crypto', apple: 'Paid in the App Store' };

const titleOf = ({ kind, made }: CreditLine): string => {
  if (kind === 'purchase') return 'Credits added';
  if (kind === 'reversal') return 'Payment refunded';
  const what = made ? nameOf(made) : 'Something you made';
  return kind === 'refund' ? `${what}, credits returned` : what;
};
const noteOf = ({ kind, made, way }: CreditLine): string | null => {
  if (kind === 'refund') return 'It didn’t work out, so it cost nothing';
  return way ? WAYS[way] : modelName(made?.model);
};

function History({ history, onMore }: { history: CreditHistory; onMore: () => Promise<void> }) {
  if (history.lines.length === 0) return <p>Nothing here yet. Every credit you add or use will be listed here.</p>;
  return (
    <>
      <table className="lines">
        <thead><tr><th scope="col">What</th><th scope="col">When</th><th scope="col">Credits</th></tr></thead>
        <tbody>
          {history.lines.map((l) => (
            <tr key={l.id}>
              <td>{titleOf(l)}{noteOf(l) ? <small>{noteOf(l)}</small> : null}</td>
              <td>{dayAndTime(l.at)}</td>
              <td data-in={l.credits > 0 || undefined}>{l.credits > 0 ? '+' : l.credits < 0 ? '−' : ''}{count(Math.abs(l.credits))}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {history.next ? <button type="button" className="btn btn-line" onClick={() => void onMore()}>Show more</button> : null}
    </>
  );
}

export function Credits() {
  const { studio, withToken } = useStudioState();
  const [history, setHistory] = useState<CreditHistory | null>(null);
  const [failed, setFailed] = useState(false);
  const load = useCallback(async () => {
    const found = await withToken((t) => getCreditHistory(t));
    if (found) setHistory(found);
    setFailed(!found);
  }, [withToken]);
  // Looked up again whenever the balance moves, such as when a payment lands.
  const balance = studio?.credits;
  useEffect(() => {
    const look = async () => load();
    void look();
  }, [balance, load]);

  const more = async () => {
    const before = history?.next;
    const page = before ? await withToken((t) => getCreditHistory(t, before)) : null;
    if (page) setHistory((old) => old && { ...old, lines: [...old.lines, ...page.lines], next: page.next });
  };
  const days = history ? usedByDay(history.used, USAGE_DAYS, new Date()) : null;
  const month = days?.reduce((n, d) => n + d.credits, 0);

  return (
    <div className="studio-page">
      <div className="studio-head">
        <div>
          <h1>Credits</h1>
          <p>One credit is one cent. You see the price of everything before it’s made, and anything that doesn’t work out costs nothing.</p>
        </div>
      </div>
      <dl className="stats">
        <Stat name="Balance" value={<span className="studio-credits">{balance === undefined ? '…' : `${count(balance)} credits`}</span>} note={balance === undefined ? null : `Worth ${dollars(balance)}`} />
        <Stat name="Used today" value={days ? count(days.at(-1)!.credits) : '…'} note={days ? dollars(days.at(-1)!.credits) : null} />
        <Stat name={`Used in ${USAGE_DAYS} days`} value={month === undefined ? '…' : count(month)} note={month === undefined ? null : dollars(month)} />
      </dl>
      <div className="studio-two">
        <section className="card" aria-labelledby="usage">
          <h2 id="usage">What you’ve used</h2>
          {days ? <UsageChart days={days} /> : null}
        </section>
        <TopUp studio={studio} withToken={withToken} />
      </div>
      <section className="card" aria-labelledby="history">
        <h2 id="history">History</h2>
        {history ? <History history={history} onMore={more} /> : failed ? <p role="alert">We couldn’t load your history just now. <button type="button" className="link" onClick={() => void load()}>Try again</button></p> : null}
      </section>
    </div>
  );
}
