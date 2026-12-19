'use client';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useEffect, useState } from 'react';
import {
  MAX_TEAM_SEATS,
  MIN_TEAM_SEATS,
  SCRIBE_FREE_NOTES_PER_MONTH,
  SCRIBE_PRICE_CENTS,
  SCRIBE_TRIAL_DAYS,
  type BillingPeriod,
  type PaidScribePlan,
  type ScribeBilling,
} from '@libertino/contracts';
import { ScribeApiError, getBilling, openBillingPortal, startCheckout } from '@/lib/scribeApi';
import { clearPickedPlan, SCRIBE_HOME } from '@/lib/scribeAuth';
import { ScribeLogo } from './ScribeLogo';
import { useScribeUser } from './useScribeUser';

const CENTS_PER_DOLLAR = 100;
const MONTHS_PER_YEAR = 12;

const dollars = (cents: number) => `$${(cents / CENTS_PER_DOLLAR).toLocaleString('en-US', { maximumFractionDigits: 0 })}`;

// The price shown big on a card: per month, even when billed yearly.
const monthly = (plan: PaidScribePlan, period: BillingPeriod) =>
  period === 'month' ? SCRIBE_PRICE_CENTS[plan].month : Math.round(SCRIBE_PRICE_CENTS[plan].year / MONTHS_PER_YEAR);

const ERRORS: Partial<Record<ScribeApiError['code'], string>> = {
  billing_unavailable: "Paid plans aren't open yet. You can keep using Free.",
  already_subscribed: 'You already have a paid plan. Use "Manage billing" to change it.',
  network: "Couldn't reach Libertino. Check your connection and try again.",
};
const errorText = (error: unknown) =>
  (error instanceof ScribeApiError && ERRORS[error.code]) || "Couldn't open checkout. Try again in a minute.";

const clampSeats = (value: number) => Math.min(MAX_TEAM_SEATS, Math.max(MIN_TEAM_SEATS, Math.round(value) || MIN_TEAM_SEATS));

const useBilling = (ready: boolean) => {
  const [billing, setBilling] = useState<ScribeBilling | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (!ready) return;
    let cancelled = false;
    const load = async () => {
      try {
        const info = await getBilling();
        if (!cancelled) setBilling(info);
      } catch {
        if (!cancelled) setFailed(true);
      }
    };
    void load();
    return () => {
      cancelled = true;
    };
  }, [ready]);
  return { billing, failed };
};

export function PlansScreen() {
  const { user } = useScribeUser({ needsOnboarding: true });
  const { billing, failed } = useBilling(Boolean(user));
  const picked = useSearchParams().get('plan');
  const [period, setPeriod] = useState<BillingPeriod>('year');
  const [seats, setSeats] = useState(MIN_TEAM_SEATS);
  const [busy, setBusy] = useState<PaidScribePlan | 'portal' | null>(null);
  const [error, setError] = useState('');

  // The plan picked on the homepage has done its job once this page opens.
  useEffect(() => clearPickedPlan(), []);

  if (!user || (!billing && !failed)) return <div className="sc-loading">Loading…</div>;

  const owner = billing?.role === 'owner';
  const open = Boolean(billing?.card);
  const trial = Boolean(billing?.trialOpen);
  const current = billing?.plan ?? 'free';

  const go = async (action: PaidScribePlan | 'portal') => {
    setError('');
    setBusy(action);
    try {
      const url = action === 'portal' ? await openBillingPortal() : await startCheckout({ plan: action, period, ...(action === 'team' ? { seats } : {}) });
      window.location.assign(url);
    } catch (caught) {
      setError(errorText(caught));
      setBusy(null);
    }
  };

  const yearly = period === 'year';
  const billedLine = (plan: PaidScribePlan, count = 1) =>
    yearly ? `Billed ${dollars(SCRIBE_PRICE_CENTS[plan].year * count)} a year` : `Billed ${dollars(SCRIBE_PRICE_CENTS[plan].month * count)} a month`;

  const paidButton = (plan: PaidScribePlan, label: string) => {
    if (owner) {
      return (
        <button className="sc-btn wide" type="button" onClick={() => go('portal')} disabled={busy !== null}>
          {busy === 'portal' ? 'Opening…' : 'Manage billing'}
        </button>
      );
    }
    return (
      <button className={`sc-btn wide${plan === 'pro' ? ' act' : ''}`} type="button" onClick={() => go(plan)} disabled={!open || busy !== null}>
        {busy === plan ? 'Opening checkout…' : label}
      </button>
    );
  };

  return (
    <>
      <header className="sc-dash-top">
        <ScribeLogo href={SCRIBE_HOME} />
        <div className="sc-who">
          <Link className="sc-btn" href={SCRIBE_HOME}>
            All visits
          </Link>
        </div>
      </header>
      <main className="sc-dash sc-plans">
        <h1>Pick your plan</h1>
        <p className="sc-lead">Every plan records visits and writes notes in your style. Paid plans have no note limit.</p>

        <div className="sc-period" role="radiogroup" aria-label="Billing period">
          <button type="button" role="radio" aria-checked={!yearly} className={yearly ? '' : 'on'} onClick={() => setPeriod('month')}>
            Monthly
          </button>
          <button type="button" role="radio" aria-checked={yearly} className={yearly ? 'on' : ''} onClick={() => setPeriod('year')}>
            Yearly <span>save 20%</span>
          </button>
        </div>

        {failed ? <p className="sc-error">Couldn&apos;t load your plan. Reload the page to try again.</p> : null}
        {billing && !open ? <p className="sc-info">Paid plans aren&apos;t open yet. You can keep using Free, and upgrade here once they open.</p> : null}
        {error ? <p className="sc-error" role="alert">{error}</p> : null}

        <div className="sc-plan-grid">
          <section className={`sc-card sc-plan${current === 'free' ? ' current' : ''}`} aria-labelledby="plan-free">
            <h2 id="plan-free">Free</h2>
            <p className="sc-price">
              $0<span>/mo</span>
            </p>
            <p className="sc-fine">No card needed.</p>
            <ul>
              <li>{SCRIBE_FREE_NOTES_PER_MONTH} notes a month</li>
              <li>Record or paste any visit</li>
              <li>Notes in your style, ready to copy</li>
            </ul>
            {current === 'free' ? <p className="sc-tag">Your plan</p> : null}
          </section>

          <section className={`sc-card sc-plan${current === 'pro' ? ' current' : ''}${picked === 'pro' ? ' picked' : ''}`} aria-labelledby="plan-pro">
            <h2 id="plan-pro">Pro</h2>
            <p className="sc-price">
              {dollars(monthly('pro', period))}
              <span>/mo</span>
            </p>
            <p className="sc-fine">{billedLine('pro')}</p>
            <ul>
              <li>Unlimited notes</li>
              <li>Everything in Free</li>
              {trial ? <li>First {SCRIBE_TRIAL_DAYS} days free</li> : null}
            </ul>
            {current === 'pro' ? <p className="sc-tag">Your plan</p> : null}
            {paidButton('pro', trial ? `Start ${SCRIBE_TRIAL_DAYS} free days` : 'Get Pro')}
            {trial && !owner ? <p className="sc-fine">You add a card, then pay nothing for {SCRIBE_TRIAL_DAYS} days. Cancel before then and you&apos;re never charged.</p> : null}
          </section>

          <section className={`sc-card sc-plan${current === 'team' ? ' current' : ''}${picked === 'team' ? ' picked' : ''}`} aria-labelledby="plan-team">
            <h2 id="plan-team">Team</h2>
            <p className="sc-price">
              {dollars(monthly('team', period))}
              <span>/seat/mo</span>
            </p>
            <p className="sc-fine">{billedLine('team', seats)} for {seats} seats</p>
            <ul>
              <li>Pro for everyone in your practice</li>
              <li>Add or remove people by email</li>
              <li>One bill</li>
            </ul>
            {current === 'team' ? <p className="sc-tag">{owner ? 'Your plan' : 'You have a seat'}</p> : null}
            {owner ? null : (
              <label className="sc-seats">
                Seats
                <input
                  type="number"
                  min={MIN_TEAM_SEATS}
                  max={MAX_TEAM_SEATS}
                  value={seats}
                  onChange={(event) => setSeats(clampSeats(Number(event.target.value)))}
                />
              </label>
            )}
            {paidButton('team', 'Get Team')}
          </section>
        </div>

        <p className="sc-fine sc-plans-foot">
          Prices in US dollars. Payments go through Stripe, and Libertino never sees your card. Libertino is in preview: paid plans don&apos;t
          include a HIPAA business associate agreement yet.
        </p>
      </main>
    </>
  );
}
