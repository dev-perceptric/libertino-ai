'use client';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useEffect, useState } from 'react';
import { NOTE_STYLES, type ScribeBilling, type ScribeUsage } from '@libertino/contracts';
import { getBilling, getUsage, openBillingPortal } from '@/lib/scribeApi';
import { openVisitVault, type VisitSummary } from '@/lib/visitVault';
import { ScribeLogo } from './ScribeLogo';
import { useScribeUser } from './useScribeUser';
import { scribeAuth, SCRIBE_HOME } from '@/lib/scribeAuth';

const MORNING_ENDS = 12;
const AFTERNOON_ENDS = 18;

const greeting = (hour: number) => {
  if (hour < MORNING_ENDS) return 'Good morning';
  if (hour < AFTERNOON_ENDS) return 'Good afternoon';
  return 'Good evening';
};

const SECOND_MS = 1000;
const SECONDS_PER_MINUTE = 60;
const minutes = (ms: number) => Math.max(1, Math.round(ms / SECOND_MS / SECONDS_PER_MINUTE));

// Right after checkout, Stripe's message that turns the plan on can take a few seconds to arrive.
const PLAN_CHECKS = 6;
const PLAN_CHECK_MS = 2000;
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

// Asks for the plan until it is a paid one, or the checks run out.
const billingAfterCheckout = async (checksLeft: number, cancelled: () => boolean): Promise<ScribeBilling> => {
  const info = await getBilling();
  if (info.plan !== 'free' || checksLeft <= 1 || cancelled()) return info;
  await wait(PLAN_CHECK_MS);
  return billingAfterCheckout(checksLeft - 1, cancelled);
};

const listVisits = async () => (await openVisitVault()).list();

const usageOrNull = async () => {
  try {
    return await getUsage();
  } catch {
    return null;
  }
};

// Visits saved in this browser, newest first, this month's note count and the plan.
const useDashboardData = (ready: boolean, justPaid: boolean) => {
  const [visits, setVisits] = useState<VisitSummary[] | null>(null);
  const [usage, setUsage] = useState<ScribeUsage | null>(null);
  const [billing, setBilling] = useState<ScribeBilling | null>(null);
  useEffect(() => {
    if (!ready) return;
    let cancelled = false;
    const load = async () => {
      const [list, info] = await Promise.allSettled([listVisits(), billingAfterCheckout(justPaid ? PLAN_CHECKS : 1, () => cancelled)]);
      const count = await usageOrNull();
      if (cancelled) return;
      setVisits(list.status === 'fulfilled' ? list.value : []);
      setBilling(info.status === 'fulfilled' ? info.value : null);
      setUsage(count);
    };
    void load();
    return () => {
      cancelled = true;
    };
  }, [ready, justPaid]);
  return { visits, usage, billing };
};

const dateOf = (iso?: string) => (iso ? new Date(iso).toLocaleDateString([], { dateStyle: 'medium' }) : '');

// One line on how the paid plan renews or ends.
const renewLine = (billing: ScribeBilling) => {
  if (billing.trialing) return `Free week ends ${dateOf(billing.periodEnd)}.`;
  if (billing.renews) return `Renews ${dateOf(billing.periodEnd)}.`;
  return `Ends ${dateOf(billing.periodEnd)}.`;
};

function PlanCard({ billing, usage }: { billing: ScribeBilling | null; usage: ScribeUsage | null }) {
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const manage = async () => {
    setBusy(true);
    setFailed(false);
    try {
      window.location.assign(await openBillingPortal());
    } catch {
      setFailed(true);
      setBusy(false);
    }
  };
  const manageButton = (
    <button className="sc-btn" type="button" onClick={manage} disabled={busy}>
      {busy ? 'Opening…' : 'Manage billing'}
    </button>
  );
  const usedLine = usage ? `${usage.used} notes written this month.` : '';

  if (billing?.plan === 'pro' || (billing?.plan === 'team' && billing.role === 'owner')) {
    const team = billing.plan === 'team';
    return (
      <section className="sc-card" aria-labelledby="plan-title">
        <h3 id="plan-title">Plan</h3>
        <p>
          <b>{team ? 'Team' : 'Pro'}</b>: unlimited notes{team ? ` for ${billing.seats} seats` : ''}.
        </p>
        <p className="sc-fine">
          {renewLine(billing)} {usedLine}
        </p>
        <div className="sc-plan-actions">
          {team ? (
            <Link className="sc-btn" href="/scribe/team">
              Manage team
            </Link>
          ) : null}
          {manageButton}
        </div>
        {failed ? <p className="sc-error">Couldn&apos;t open billing. Try again in a minute.</p> : null}
      </section>
    );
  }
  if (billing?.plan === 'team') {
    return (
      <section className="sc-card" aria-labelledby="plan-title">
        <h3 id="plan-title">Plan</h3>
        <p>
          <b>Team</b>: unlimited notes. Your practice pays for your seat.
        </p>
        <p className="sc-fine">{usedLine}</p>
      </section>
    );
  }
  return (
    <section className="sc-card" aria-labelledby="plan-title">
      <h3 id="plan-title">Plan</h3>
      <p>
        <b>Free</b>: {usage && usage.limit !== null ? `${usage.used} of ${usage.limit} notes used this month.` : '20 notes a month.'}
      </p>
      <Link className="sc-btn act sc-plan-cta" href="/scribe/plans">
        {billing?.trialOpen ? 'Try Pro free for 7 days' : 'Upgrade to Pro'}
      </Link>
    </section>
  );
}

export function Dashboard() {
  const router = useRouter();
  const upgraded = useSearchParams().get('upgraded');
  const { user } = useScribeUser({ needsOnboarding: true });
  const { visits, usage, billing } = useDashboardData(Boolean(user), Boolean(upgraded));
  if (!user) return <div className="sc-loading">Loading…</div>;

  // The session only exists in the browser, so from here on this runs on the client.
  const hello = greeting(new Date().getHours());
  const turningOn = Boolean(upgraded) && billing?.plan === 'free';

  const style = NOTE_STYLES.find((item) => item.id === user.noteStyle);

  const signOut = async () => {
    await scribeAuth.signOut();
    router.replace('/scribe/login');
  };

  return (
    <>
      <header className="sc-dash-top">
        <ScribeLogo href={SCRIBE_HOME} />
        <div className="sc-who">
          <span>{user.email}</span>
          <button className="sc-btn" type="button" onClick={signOut}>
            Log out
          </button>
        </div>
      </header>
      <main className="sc-dash">
        <h1>
          {hello}, {user.name.split(' ')[0]}.
        </h1>
        <p className="sc-lead">Your account is ready.</p>
        {upgraded && billing && !turningOn ? (
          <p className="sc-info sc-banner" role="status">
            Thanks! Your {billing.plan === 'team' ? 'Team' : 'Pro'} plan is on. Notes have no limit now.
          </p>
        ) : null}
        {turningOn ? (
          <p className="sc-info sc-banner" role="status">
            Payment received. Your plan can take a minute to turn on. Reload this page if it still says Free.
          </p>
        ) : null}
        <div className="sc-dash-grid">
          <div className="sc-main-col">
            <section className="sc-card sc-visit" aria-labelledby="visit-title">
              <div className="sc-mic" aria-hidden="true">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6">
                  <rect x="9" y="3" width="6" height="11" rx="3" />
                  <path d="M5 11a7 7 0 0 0 14 0M12 18v3" />
                </svg>
              </div>
              <h2 id="visit-title">Start a visit</h2>
              <p>Libertino listens to the visit and writes your {style ? style.name : ''} note when you&apos;re done.</p>
              <Link className="sc-btn act" href="/scribe/visit">
                Start a visit
              </Link>
            </section>
            <section className="sc-card" aria-labelledby="visits-title">
              <h3 id="visits-title">Recent visits</h3>
              {visits === null ? <p className="sc-fine">Loading…</p> : null}
              {visits?.length === 0 ? <p className="sc-fine">Your visits show up here. They&apos;re saved on this device only.</p> : null}
              {visits?.length ? (
                <ul className="sc-visits">
                  {visits.map((visit) => (
                    <li key={visit.id}>
                      <Link href={`/scribe/visit?id=${visit.id}`}>
                        <b>{visit.title}</b>
                        <span>
                          {new Date(visit.createdAt).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}
                          {visit.durationMs ? ` · ${minutes(visit.durationMs)} min` : ''}
                        </span>
                        <em>{visit.hasNote ? 'Note ready' : 'No note yet'}</em>
                      </Link>
                    </li>
                  ))}
                </ul>
              ) : null}
            </section>
          </div>
          <div className="sc-side">
            <section className="sc-card" aria-labelledby="setup-title">
              <h3 id="setup-title">Your setup</h3>
              <dl className="sc-dl">
                <div>
                  <dt>Specialty</dt>
                  <dd>{user.specialty}</dd>
                </div>
                <div>
                  <dt>Note style</dt>
                  <dd>{style?.name}</dd>
                </div>
              </dl>
              <div className="sc-plan-actions">
                <Link className="sc-btn" href="/scribe/welcome">
                  Change
                </Link>
                <Link className="sc-btn" href="/scribe/templates">
                  Templates
                </Link>
              </div>
            </section>
            <PlanCard billing={billing} usage={usage} />
          </div>
        </div>
      </main>
    </>
  );
}
