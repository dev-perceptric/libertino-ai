'use client';
import { accountsIn, dollarsFor, postsIn, SOCIAL_PLANS } from '@libertino/contracts';
import { useState } from 'react';
import { useStudioState } from '@/hooks/studioContext';
import { useSocial } from '@/hooks/useSocial';
import { clockTime, shortDay } from '@/lib/calendar';
import { count } from '@/lib/numbers';
import { SOCIAL_FAILED } from '@/lib/socialClient';
import { Calendar } from './Calendar';
import { Accounts } from './SocialAccounts';
import { Plan, Plans } from './SocialPlan';
import { Stat } from './Stat';

// Posting to social pages: the calendar, the connected accounts and the plan. The posting itself is done from a chat.

export type Run = (work: (token: string) => Promise<string | null | void>) => Promise<void>;

export function Social() {
  const { withToken } = useStudioState();
  const { social, failed, notice, refresh } = useSocial(withToken);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  // Does one thing at a time. An address in the answer is the next page to go to.
  const run: Run = async (work) => {
    setBusy(true);
    setProblem(null);
    try {
      const url = await withToken(work);
      if (url) return location.assign(url);
      await refresh();
    } catch (e) {
      setProblem(e instanceof Error ? e.message : SOCIAL_FAILED);
    }
    setBusy(false);
  };
  const plan = social?.plan;
  const next = social?.upcoming[0];
  const allowed = plan ? accountsIn(plan.id, plan.extra) : 0;
  const posts = plan ? postsIn(plan.id, plan.extra) : 0;

  return (
    <div className="studio-page">
      {notice ? <p className="studio-said" role="status">{notice}</p> : null}
      <div className="studio-head">
        <div>
          <h1>Social</h1>
          <p>{social && !plan
            ? 'Add a plan to post what you make to Instagram, TikTok, YouTube and six more networks, right from your chat. Your credits stay separate, and you can cancel whenever you like.'
            : 'Ask your chat to post anything from your gallery, now or later. It shows you the post first, and nothing goes out until you say yes.'}</p>
        </div>
      </div>
      {problem ? <p className="error" role="alert">{problem}</p> : null}
      {failed && !social ? <p role="alert">We couldn’t load your social pages just now. <button type="button" className="link" onClick={() => void refresh()}>Try again</button></p> : null}
      {social && !social.open ? <p className="card">Posting to your social pages is coming here soon.</p> : null}
      {social && plan ? (
        <>
          <dl className="stats">
            <Stat name="Next post" value={next ? shortDay(new Date(next.at)) : 'None yet'} note={next ? `At ${clockTime(next.at)}` : 'Nothing is scheduled'} />
            <Stat name="Posts this month" value={`${count(social.postsUsed)} of ${count(posts)}`} part={social.postsUsed / posts} note="Each account counts as one" />
            <Stat name="Accounts" value={social.accounts ? `${social.accounts.length} of ${allowed}` : '…'} part={(social.accounts?.length ?? 0) / allowed} />
            <Stat name="Plan" value={SOCIAL_PLANS[plan.id].name} note={plan.by === 'apple' ? 'Paid in the App Store' : `$${dollarsFor(plan.id, plan.extra)} a month`} />
          </dl>
          <Calendar upcoming={social.upcoming} busy={busy} run={run} withToken={withToken} />
          <div className="studio-two studio-short">
            <Accounts social={social} canConnect busy={busy} run={run} />
            <Plan social={social} plan={plan} busy={busy} run={run} />
          </div>
        </>
      ) : null}
      {social?.open && !plan ? (
        <>
          {social.card ? <Plans busy={busy} run={run} /> : <p className="card">You’ll be able to choose a plan here soon.</p>}
          {/* After a plan ends, accounts stay connected for a while and can still be removed, and what went out stays on the calendar. */}
          {social.accounts?.length ? (
            <>
              <Calendar upcoming={social.upcoming} busy={busy} run={run} withToken={withToken} />
              <Accounts social={social} canConnect={false} busy={busy} run={run} />
            </>
          ) : null}
        </>
      ) : null}
    </div>
  );
}
