'use client';
import {
  accountsIn, dollarsFor, EXTRA_ACCOUNT_DOLLARS, MAX_EXTRA_ACCOUNTS, NETWORK_IDS, NETWORKS, postsIn, SOCIAL_PLANS,
  type Network, type SocialInfo, type SocialPlanId, type SocialPost,
} from '@libertino/contracts';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { formatDay, openPayment } from '@/lib/billingClient';
import { cancelPost, choosePlan, connectAccount, disconnectAccount, SOCIAL_FAILED } from '@/lib/socialClient';

// Posting to social pages: choosing a plan, connecting accounts, and the posts that are waiting. The posting itself is
// done from a chat.

type Props = { social: SocialInfo; onChanged: () => Promise<unknown>; withToken: <T>(run: (token: string) => Promise<T>) => Promise<T | null> };
type Run = (work: (token: string) => Promise<string | null | void>) => Promise<void>;

const count = (n: number) => n.toLocaleString('en-US');
const timeOf = (iso: string) => new Date(iso).toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'short' });
// eslint-disable-next-line @next/next/no-img-element -- a small local logo
const Mark = ({ network }: { network: Network }) => <img src={`/logos/${network}.svg`} alt="" width={22} height={22} />;

function Extra({ value, onChange }: { value: number; onChange: (n: number) => void }) {
  return (
    <label className="social-extra">
      <input type="number" inputMode="numeric" min={0} max={MAX_EXTRA_ACCOUNTS} value={value} onChange={(e) => onChange(Math.min(MAX_EXTRA_ACCOUNTS, Math.max(0, Math.floor(Number(e.target.value)) || 0)))} />
      <span>extra accounts, at ${EXTRA_ACCOUNT_DOLLARS} a month each</span>
    </label>
  );
}

function Plans({ busy, run }: { busy: boolean; run: Run }) {
  const [extra, setExtra] = useState(0);
  return (
    <div className="social-cards">
      {(Object.keys(SOCIAL_PLANS) as SocialPlanId[]).map((id) => {
        const more = id === 'agency' ? extra : 0;
        return (
          <div className="social-card" key={id}>
            <h3>{SOCIAL_PLANS[id].name}</h3>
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

function Plan({ social, plan, busy, run }: { social: SocialInfo; plan: NonNullable<SocialInfo['plan']>; busy: boolean; run: Run }) {
  // What they'd change to, shown with its price before anything is charged.
  const [next, setNext] = useState<{ plan: SocialPlanId; extra: number } | null>(null);
  const other: SocialPlanId = plan.id === 'agency' ? 'creator' : 'agency';
  const [now, then] = [dollarsFor(plan.id, plan.extra), next ? dollarsFor(next.plan, next.extra) : 0];
  return (
    <div className="social-plan">
      <h3>{SOCIAL_PLANS[plan.id].name}</h3>
      <p className="social-price"><b>${now}</b> a month</p>
      <p>
        {social.accounts ? `${social.accounts.length} of ${accountsIn(plan.id, plan.extra)} accounts are connected. ` : ''}
        {count(social.postsUsed)} of {count(postsIn(plan.id, plan.extra))} posts are used this month, and a post on three accounts counts as three.
      </p>
      <p>{plan.renews ? 'It renews' : 'It ends'} on {formatDay(plan.periodEnd)}.</p>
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
    </div>
  );
}

function Accounts({ social, canConnect, busy, run }: { social: SocialInfo; canConnect: boolean; busy: boolean; run: Run }) {
  const [bluesky, setBluesky] = useState(false);
  const [asking, setAsking] = useState<string | null>(null);
  const connect = (network: Network) => (network === 'bluesky' ? setBluesky(!bluesky) : void run((t) => connectAccount({ network }, t)));
  const signIn = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    void run((t) => connectAccount({ network: 'bluesky', bluesky: { handle: String(form.get('handle')).trim().replace(/^@/, ''), appPassword: String(form.get('password')).trim() } }, t));
  };
  return (
    <div className="social-accounts">
      <h3>Your accounts</h3>
      {!social.accounts ? <p>We couldn’t load your accounts just now. Please try again in a minute.</p> : social.accounts.length > 0 ? (
        <ul className="social-rows">
          {social.accounts.map((a) => (
            <li key={a.id}>
              <Mark network={a.network} />
              <span>{a.name || NETWORKS[a.network]}<small>{NETWORKS[a.network]}</small></span>
              {asking === a.id ? (
                <>
                  <button type="button" className="link" disabled={busy} onClick={() => void run((t) => disconnectAccount(a.id, t))}>Yes, disconnect</button>
                  <button type="button" className="link" onClick={() => setAsking(null)}>Keep it</button>
                </>
              ) : <button type="button" className="link" aria-label={`Disconnect ${a.name} on ${NETWORKS[a.network]}`} onClick={() => setAsking(a.id)}>Disconnect</button>}
            </li>
          ))}
        </ul>
      ) : <p>Nothing is connected yet. Choose a network below, and you’ll sign in on its own page.</p>}
      {canConnect ? (
        <>
          <h3>Connect an account</h3>
          <div className="social-networks">
            {NETWORK_IDS.map((n) => <button key={n} type="button" disabled={busy} aria-expanded={n === 'bluesky' ? bluesky : undefined} onClick={() => connect(n)}><Mark network={n} />{NETWORKS[n]}</button>)}
          </div>
        </>
      ) : null}
      {bluesky ? (
        <form className="social-bluesky" onSubmit={signIn}>
          <label>Your Bluesky handle<input name="handle" required placeholder="you.bsky.social" autoComplete="off" autoCapitalize="none" /></label>
          <label>App password<input name="password" type="password" required autoComplete="off" /></label>
          <button type="submit" className="btn btn-dark" disabled={busy}>Connect</button>
          <p className="studio-note">You can make an app password in Bluesky, under Settings, then Privacy and security. We pass it on to connect your account and don’t keep it here.</p>
        </form>
      ) : null}
    </div>
  );
}

function Upcoming({ posts, busy, run }: { posts: SocialPost[]; busy: boolean; run: Run }) {
  return (
    <>
      <h3>Coming up</h3>
      <ul className="social-rows">
        {posts.map((p) => (
          <li key={p.id}>
            {[...new Set(p.places.map((x) => x.network))].map((n) => <Mark key={n} network={n} />)}
            <span>{p.caption || 'A post without words'}<small>{timeOf(p.at)}, {p.places.map((x) => `${x.account} on ${NETWORKS[x.network]}`).join(', ')}</small></span>
            <button type="button" className="link" disabled={busy} onClick={() => void run((t) => cancelPost(p.id, t))}>Cancel post</button>
          </li>
        ))}
      </ul>
    </>
  );
}

export function Social({ social, onChanged, withToken }: Props) {
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const section = useRef<HTMLElement>(null);
  // This section arrives after the page does, so a link to it can't find it by itself.
  useEffect(() => {
    if (location.hash === '#social') section.current?.scrollIntoView();
  }, []);

  // Does one thing at a time. An address in the answer is the next page to go to.
  const run: Run = async (work) => {
    setBusy(true);
    setProblem(null);
    try {
      const url = await withToken(work);
      if (url) return location.assign(url);
      await onChanged();
    } catch (e) {
      setProblem(e instanceof Error ? e.message : SOCIAL_FAILED);
    }
    setBusy(false);
  };
  const { plan, upcoming } = social;

  return (
    <section className="studio-social" id="social" ref={section} aria-labelledby="social-title">
      <div className="studio-head">
        <div>
          <h2 id="social-title">Your social pages</h2>
          <p>{plan
            ? 'Ask your chat to post anything from your gallery, now or later. It shows you the post first, and nothing goes out until you say yes.'
            : 'Add a plan to post what you make to Instagram, TikTok, YouTube and six more networks, right from your chat. Your credits stay separate, and you can cancel whenever you like.'}</p>
        </div>
      </div>
      {problem ? <p className="error" role="alert">{problem}</p> : null}
      {plan ? (
        <div className="social-now">
          <Plan social={social} plan={plan} busy={busy} run={run} />
          <Accounts social={social} canConnect busy={busy} run={run} />
        </div>
      ) : social.card ? <Plans busy={busy} run={run} /> : <p>You’ll be able to choose a plan here soon.</p>}
      {/* After a plan ends, accounts stay connected for a while and can still be removed. */}
      {!plan && social.accounts?.length ? <Accounts social={social} canConnect={false} busy={busy} run={run} /> : null}
      {upcoming.length > 0 ? <Upcoming posts={upcoming} busy={busy} run={run} /> : null}
    </section>
  );
}
