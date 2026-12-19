'use client';
import Link from 'next/link';
import { useEffect, useState, type FormEvent } from 'react';
import type { TeamInfo } from '@libertino/contracts';
import { ScribeApiError, addTeamMember, getTeam, openBillingPortal, removeTeamMember } from '@/lib/scribeApi';
import { SCRIBE_HOME } from '@/lib/scribeAuth';
import { ScribeLogo } from './ScribeLogo';
import { useScribeUser } from './useScribeUser';

const ERRORS: Partial<Record<ScribeApiError['code'], string>> = {
  no_seats: 'Every seat is taken. Add seats in "Change seats", or remove someone first.',
  invalid_request: 'Enter a valid email address. You already have your own seat.',
  network: "Couldn't reach Libertino. Check your connection and try again.",
};
const errorText = (error: unknown) => (error instanceof ScribeApiError && ERRORS[error.code]) || 'Something went wrong. Try again.';

// The team, or 'none' when this account doesn't pay for a Team plan.
const useTeam = (ready: boolean) => {
  const [team, setTeam] = useState<TeamInfo | 'none' | null>(null);
  useEffect(() => {
    if (!ready) return;
    let cancelled = false;
    const load = async () => {
      try {
        const info = await getTeam();
        if (!cancelled) setTeam(info);
      } catch {
        if (!cancelled) setTeam('none');
      }
    };
    void load();
    return () => {
      cancelled = true;
    };
  }, [ready]);
  return { team, setTeam };
};

export function TeamScreen() {
  const { user } = useScribeUser({ needsOnboarding: true });
  const { team, setTeam } = useTeam(Boolean(user));
  const [email, setEmail] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [note, setNote] = useState('');

  if (!user || team === null) return <div className="sc-loading">Loading…</div>;

  const run = async (action: () => Promise<TeamInfo>, done: string) => {
    setError('');
    setNote('');
    setBusy(true);
    try {
      setTeam(await action());
      setNote(done);
      return true;
    } catch (caught) {
      setError(errorText(caught));
      return false;
    } finally {
      setBusy(false);
    }
  };

  const add = async (event: FormEvent) => {
    event.preventDefault();
    const address = email.trim();
    if (await run(() => addTeamMember(address), `Added ${address}. We sent them an email.`)) setEmail('');
  };

  const changeSeats = async () => {
    setBusy(true);
    try {
      window.location.assign(await openBillingPortal());
    } catch (caught) {
      setError(errorText(caught));
      setBusy(false);
    }
  };

  const header = (
    <header className="sc-dash-top">
      <ScribeLogo href={SCRIBE_HOME} />
      <div className="sc-who">
        <Link className="sc-btn" href={SCRIBE_HOME}>
          All visits
        </Link>
      </div>
    </header>
  );

  if (team === 'none') {
    return (
      <>
        {header}
        <main className="sc-dash">
          <h1>Your team</h1>
          <p className="sc-lead">Team settings are for the person who pays for a Team plan.</p>
          <Link className="sc-btn act" href="/scribe/plans?plan=team">
            See the Team plan
          </Link>
        </main>
      </>
    );
  }

  const used = team.members.length + 1;
  const full = used >= team.seats;

  return (
    <>
      {header}
      <main className="sc-dash sc-team">
        <h1>Your team</h1>
        <p className="sc-lead">
          {used} of {team.seats} seats used. You take one seat. Everyone else gets unlimited notes once they log in with the email you add.
        </p>
        <section className="sc-card" aria-labelledby="add-title">
          <h3 id="add-title">Add someone</h3>
          <form className="sc-team-add" onSubmit={add}>
            <label className="sr-only" htmlFor="member-email">
              Their work email
            </label>
            <input
              id="member-email"
              type="email"
              required
              placeholder="Their work email"
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              disabled={busy || full}
            />
            <button className="sc-btn act" type="submit" disabled={busy || full}>
              Add
            </button>
          </form>
          {full ? <p className="sc-fine">Every seat is taken. Add seats to invite more people.</p> : null}
          {error ? <p className="sc-error" role="alert">{error}</p> : null}
          {note ? <p className="sc-fine" role="status">{note}</p> : null}
        </section>
        <section className="sc-card" aria-labelledby="members-title">
          <h3 id="members-title">People</h3>
          <ul className="sc-members">
            <li>
              <span>{user.email}</span>
              <em>You</em>
            </li>
            {team.members.map((member) => (
              <li key={member.email}>
                <span>{member.email}</span>
                <em>{member.joined ? 'Joined' : 'Invited'}</em>
                <button className="sc-btn" type="button" disabled={busy} onClick={() => run(() => removeTeamMember(member.email), `Removed ${member.email}.`)}>
                  Remove
                </button>
              </li>
            ))}
          </ul>
        </section>
        <button className="sc-btn" type="button" onClick={changeSeats} disabled={busy}>
          Change seats or billing
        </button>
      </main>
    </>
  );
}
