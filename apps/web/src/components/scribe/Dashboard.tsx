'use client';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { NOTE_STYLES, type ScribePlan } from '@libertino/contracts';
import { ScribeLogo } from './ScribeLogo';
import { useScribeUser } from './useScribeUser';
import { pickedPlan, scribeAuth, SCRIBE_HOME } from '@/lib/scribeAuth';

const MORNING_ENDS = 12;
const AFTERNOON_ENDS = 18;

const greeting = (hour: number) => {
  if (hour < MORNING_ENDS) return 'Good morning';
  if (hour < AFTERNOON_ENDS) return 'Good afternoon';
  return 'Good evening';
};

const PLAN_NAMES: Record<ScribePlan, string> = { free: 'Free', pro: 'Pro', team: 'Team' };

export function Dashboard() {
  const router = useRouter();
  const { user } = useScribeUser({ needsOnboarding: true });
  if (!user) return <div className="sc-loading">Loading…</div>;

  // The session only exists in the browser, so from here on this runs on the client.
  const hello = greeting(new Date().getHours());
  const plan = pickedPlan();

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
        <div className="sc-dash-grid">
          <section className="sc-card sc-visit" aria-labelledby="visit-title">
            <div className="sc-mic" aria-hidden="true">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6">
                <rect x="9" y="3" width="6" height="11" rx="3" />
                <path d="M5 11a7 7 0 0 0 14 0M12 18v3" />
              </svg>
            </div>
            <h2 id="visit-title">Start a visit</h2>
            <p>Libertino listens to the visit and writes your {style ? style.name : ''} note when you&apos;re done.</p>
            <button className="sc-btn act" type="button" disabled>
              Start a visit
            </button>
            <p className="sc-soon sc-fine">Recording opens soon. We&apos;ll email you the day it&apos;s ready.</p>
          </section>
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
              <Link className="sc-btn" href="/scribe/welcome">
                Change
              </Link>
            </section>
            <section className="sc-card" aria-labelledby="plan-title">
              <h3 id="plan-title">Plan</h3>
              <p>
                <b>Free</b>: 20 notes a month.
              </p>
              {plan !== 'free' ? (
                <p className="sc-fine" style={{ marginTop: 8 }}>
                  You picked {PLAN_NAMES[plan]}. Paid plans open with recording, and you&apos;ll be able to upgrade here.
                </p>
              ) : null}
            </section>
          </div>
        </div>
      </main>
    </>
  );
}
