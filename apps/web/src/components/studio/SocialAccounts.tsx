'use client';
import { NETWORK_IDS, NETWORKS, type Network, type SocialInfo } from '@libertino/contracts';
import { useState, type FormEvent } from 'react';
import { connectAccount, disconnectAccount } from '@/lib/socialClient';
import { Mark } from './Mark';
import type { Run } from './Social';

// The connected accounts, and the ways to connect another.

export function Accounts({ social, canConnect, busy, run }: { social: SocialInfo; canConnect: boolean; busy: boolean; run: Run }) {
  const [bluesky, setBluesky] = useState(false);
  const [asking, setAsking] = useState<string | null>(null);
  const connect = (network: Network) => (network === 'bluesky' ? setBluesky(!bluesky) : void run((t) => connectAccount({ network }, t)));
  const signIn = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    void run((t) => connectAccount({ network: 'bluesky', bluesky: { handle: String(form.get('handle')).trim().replace(/^@/, ''), appPassword: String(form.get('password')).trim() } }, t));
  };
  return (
    <section className="card" aria-labelledby="accounts">
      <h2 id="accounts">Your accounts</h2>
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
    </section>
  );
}
