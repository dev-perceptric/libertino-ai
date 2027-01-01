'use client';
import { accountsIn, dollarsFor, EXTRA_ACCOUNT_DOLLARS, MAX_EXTRA_ACCOUNTS, postsIn, SOCIAL_PLANS, type SocialInfo, type SocialPlanId } from '@libertino/contracts';
import { useState } from 'react';
import { formatDay, openPayment } from '@/lib/billingClient';
import { count } from '@/lib/numbers';
import { choosePlan } from '@/lib/socialClient';
import type { Run } from './Social';

// Choosing a plan for posting, and changing the one someone has.

function Extra({ value, onChange }: { value: number; onChange: (n: number) => void }) {
  return (
    <label className="social-extra">
      <input type="number" inputMode="numeric" min={0} max={MAX_EXTRA_ACCOUNTS} value={value} onChange={(e) => onChange(Math.min(MAX_EXTRA_ACCOUNTS, Math.max(0, Math.floor(Number(e.target.value)) || 0)))} />
      <span>extra accounts, at ${EXTRA_ACCOUNT_DOLLARS} a month each</span>
    </label>
  );
}

export function Plans({ busy, run }: { busy: boolean; run: Run }) {
  const [extra, setExtra] = useState(0);
  return (
    <div className="social-cards">
      {(Object.keys(SOCIAL_PLANS) as SocialPlanId[]).map((id) => {
        const more = id === 'agency' ? extra : 0;
        return (
          <div className="card" key={id}>
            <h2>{SOCIAL_PLANS[id].name}</h2>
            <p className="social-price"><b>${dollarsFor(id, more)}</b> a month</p>
            <p>You can connect {accountsIn(id, more)} accounts and post up to {count(postsIn(id, more))} times a month.</p>
            {id === 'agency' ? <Extra value={extra} onChange={setExtra} /> : null}
            <button type="button" className="btn btn-dark" disabled={busy} onClick={() => void run((t) => choosePlan({ plan: id, extra: more }, false, t))}>Choose {SOCIAL_PLANS[id].name}</button>
          </div>
        );
      })}
    </div>
  );
}

const APPLE_PAGE = 'https://apps.apple.com/account/subscriptions';

export function Plan({ social, plan, busy, run }: { social: SocialInfo; plan: NonNullable<SocialInfo['plan']>; busy: boolean; run: Run }) {
  // What they'd change to, shown with its price before anything is charged.
  const [next, setNext] = useState<{ plan: SocialPlanId; extra: number } | null>(null);
  const other: SocialPlanId = plan.id === 'agency' ? 'creator' : 'agency';
  if (plan.by === 'apple') {
    return (
      <section className="card" aria-labelledby="plan">
        <h2 id="plan">Your plan</h2>
        <p><b>{SOCIAL_PLANS[plan.id].name}</b>, with {accountsIn(plan.id, 0)} accounts and {count(postsIn(plan.id, 0))} posts a month. {plan.renews ? 'It renews' : 'It ends'} on {formatDay(plan.periodEnd)}.</p>
        <p>You bought this plan in the iPhone app, so Apple looks after the payments. You can change or cancel it in the app, or on Apple’s own page.</p>
        <div className="social-links"><a className="link" href={APPLE_PAGE}>Manage it at Apple</a></div>
      </section>
    );
  }
  const [now, then] = [dollarsFor(plan.id, plan.extra), next ? dollarsFor(next.plan, next.extra) : 0];
  return (
    <section className="card" aria-labelledby="plan">
      <h2 id="plan">Your plan</h2>
      <p><b>{SOCIAL_PLANS[plan.id].name}</b>, with {accountsIn(plan.id, plan.extra)} accounts and {count(postsIn(plan.id, plan.extra))} posts a month, is ${now} a month. {plan.renews ? 'It renews' : 'It ends'} on {formatDay(plan.periodEnd)}.</p>
      {next ? (
        <div className="social-ask">
          <p><b>{SOCIAL_PLANS[next.plan].name}</b>, with {accountsIn(next.plan, next.extra)} accounts, is ${then} a month.</p>
          {next.plan === 'agency' ? <Extra value={next.extra} onChange={(extra) => setNext({ plan: 'agency', extra })} /> : null}
          <p>{then > now ? 'Your card is charged the difference for the rest of this month today.' : then < now ? 'What you’ve already paid this month comes off your next bills.' : null}</p>
          <div className="social-links">
            <button
              type="button" className="btn btn-dark" disabled={busy || (next.plan === plan.id && next.extra === plan.extra)}
              onClick={() => void run(async (t) => { const url = await choosePlan(next, true, t); setNext(null); return url; })}
            >Change my plan</button>
            <button type="button" className="link" disabled={busy} onClick={() => setNext(null)}>Keep it as it is</button>
          </div>
        </div>
      ) : (
        <div className="social-links">
          {social.card ? <button type="button" className="link" onClick={() => setNext({ plan: other, extra: 0 })}>Change to {SOCIAL_PLANS[other].name}</button> : null}
          {social.card && plan.id === 'agency' ? <button type="button" className="link" onClick={() => setNext({ plan: 'agency', extra: plan.extra })}>Extra accounts</button> : null}
          <button type="button" className="link" disabled={busy} onClick={() => void run((t) => openPayment('studio', 'month', t))}>Billing</button>
        </div>
      )}
    </section>
  );
}
