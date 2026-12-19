'use client';
import Link from 'next/link';
import { useState, type FormEvent } from 'react';
import { AuthShell, FormError, FormNote } from './AuthShell';
import { errorMessage, scribeAuth, siteUrl } from '@/lib/scribeAuth';

export function ForgotForm() {
  const [email, setEmail] = useState('');
  const [note, setNote] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setNote('');
    setError('');
    setBusy(true);
    const { error: failed } = await scribeAuth.requestPasswordReset({ email: email.trim(), redirectTo: siteUrl('/scribe/reset') });
    setBusy(false);
    if (failed) setError(errorMessage(failed));
    // The same answer whether or not the address has an account.
    else setNote('If an account uses that email, a reset link is on its way. It works for 1 hour.');
  };

  return (
    <AuthShell title="Reset your password" lead="Enter your email and we'll send you a link to pick a new password.">
      <form className="sc-form" onSubmit={submit}>
        <div className="sc-field">
          <label htmlFor="email">Email</label>
          <input id="email" type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
        </div>
        <FormNote message={note} />
        <FormError message={error} />
        <button className="sc-btn act wide" type="submit" disabled={busy}>
          {busy ? 'Sending…' : 'Send reset link'}
        </button>
      </form>
      <p className="sc-switch">
        Remembered it? <Link href="/scribe/login">Log in</Link>
      </p>
    </AuthShell>
  );
}
