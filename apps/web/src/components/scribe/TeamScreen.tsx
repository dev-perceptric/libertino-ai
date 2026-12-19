'use client';
import Link from 'next/link';
import { useEffect, useState, type FormEvent } from 'react';
import type { TeamInfo } from '@libertino/contracts';
import { ScribeApiError, addTeamMember, getTeam, openBillingPortal, removeTeamMember } from '@/lib/scribeApi';
import { Armchair, Check, CircleDot, CreditCard, Mail, UserMinus, UserPlus, Users } from 'lucide-react';
import { AppShell, PageBody, ShellLoading } from './AppShell';
import { Badge, Empty, IconButton, Th } from './ui';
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

  if (!user || team === null) return <ShellLoading />;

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

  if (team === 'none') {
    return (
      <AppShell user={user} title="Team" icon={Users}>
        <PageBody>
          <Empty
            icon={Users}
            title="Bring your practice"
            line="Team settings are for the person who pays for a Team plan."
            action={
              <Link className="sc-btn act" href="/scribe/plans?plan=team">
                See the Team plan
              </Link>
            }
          />
        </PageBody>
      </AppShell>
    );
  }

  const used = team.members.length + 1;
  const full = used >= team.seats;

  const actions = (
    <button className="sc-btn" type="button" onClick={changeSeats} disabled={busy}>
      <CreditCard aria-hidden="true" />
      Change seats or billing
    </button>
  );

  return (
    <AppShell user={user} title="Team" icon={Users} actions={actions}>
      <PageBody>
        <div className="sc-toolbar">
          <Badge tone="teal" icon={Armchair}>
            {used} of {team.seats} seats used.
          </Badge>
          <span className="grow" />
          <form className="sc-inline-form" onSubmit={add}>
            <label className="sr-only" htmlFor="member-email">
              Their work email
            </label>
            <span className="sc-search">
              <Mail aria-hidden="true" />
              <input
                id="member-email"
                className="sc-input"
                type="email"
                required
                placeholder="Their work email"
                value={email}
                onChange={(event) => setEmail(event.target.value)}
                disabled={busy || full}
              />
            </span>
            <button className="sc-btn act" type="submit" disabled={busy || full}>
              <UserPlus aria-hidden="true" />
              Add
            </button>
          </form>
        </div>
        {full ? <p className="sc-fine">Every seat is taken. Add seats to invite more people.</p> : null}
        {error ? (
          <p className="sc-error" role="alert">
            {error}
          </p>
        ) : null}
        {note ? (
          <p className="sc-note" role="status">
            <Check aria-hidden="true" />
            {note}
          </p>
        ) : null}
        <div className="sc-table-wrap">
          <table className="sc-table sc-members">
            <thead>
              <tr>
                <Th icon={Mail}>Email</Th>
                <Th icon={CircleDot}>Status</Th>
                <Th />
              </tr>
            </thead>
            <tbody>
              <tr>
                <td>
                  <span className="sc-name">
                    <span className="sc-face" aria-hidden="true">
                      {user.email[0]?.toUpperCase()}
                    </span>
                    {user.email}
                  </span>
                </td>
                <td>
                  <Badge tone="teal">You</Badge>
                </td>
                <td className="act" />
              </tr>
              {team.members.map((member) => (
                <tr key={member.email}>
                  <td>
                    <span className="sc-name">
                      <span className="sc-face" aria-hidden="true">
                        {member.email[0]?.toUpperCase()}
                      </span>
                      {member.email}
                    </span>
                  </td>
                  <td>{member.joined ? <Badge tone="green">Joined</Badge> : <Badge tone="orange">Invited</Badge>}</td>
                  <td className="act">
                    <IconButton
                      label={`Remove ${member.email}`}
                      icon={UserMinus}
                      tone="danger"
                      disabled={busy}
                      onClick={() => void run(() => removeTeamMember(member.email), `Removed ${member.email}.`)}
                    />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="sc-fine">You take one seat. Everyone else gets unlimited notes once they log in with the email you add.</p>
      </PageBody>
    </AppShell>
  );
}
