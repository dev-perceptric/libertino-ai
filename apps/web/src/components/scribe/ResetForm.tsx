'use client';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useState, type FormEvent } from 'react';
import { MIN_PASSWORD_LENGTH } from '@libertino/contracts';
import { AuthShell, FormError } from './AuthShell';
import { PasswordField } from './PasswordField';
import { errorMessage, scribeAuth } from '@/lib/scribeAuth';

export function ResetForm() {
  const params = useSearchParams();
  const token = params.get('token');
  const [password, setPassword] = useState('');
  const [again, setAgain] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);

  if (!token || params.get('error')) {
    return (
      <AuthShell title="This link has expired" lead="Reset links work for 1 hour and only once. Ask for a new one.">
        <Link className="sc-btn act wide" href="/scribe/forgot">
          Send a new link
        </Link>
      </AuthShell>
    );
  }

  if (done) {
    return (
      <AuthShell title="Password updated" lead="You can log in with your new password. Other devices were signed out.">
        <Link className="sc-btn act wide" href="/scribe/login">
          Log in
        </Link>
      </AuthShell>
    );
  }

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setError('');
    if (password !== again) {
      setError("The two passwords don't match.");
      return;
    }
    setBusy(true);
    const { error: failed } = await scribeAuth.resetPassword({ newPassword: password, token });
    setBusy(false);
    if (failed) setError(errorMessage(failed));
    else setDone(true);
  };

  return (
    <AuthShell title="Pick a new password">
      <form className="sc-form" onSubmit={submit}>
        <PasswordField label="New password" autoComplete="new-password" value={password} onChange={setPassword} hint={`At least ${MIN_PASSWORD_LENGTH} characters.`} />
        <PasswordField label="Type it again" autoComplete="new-password" value={again} onChange={setAgain} />
        <FormError message={error} />
        <button className="sc-btn act wide" type="submit" disabled={busy}>
          {busy ? 'Saving…' : 'Save new password'}
        </button>
      </form>
    </AuthShell>
  );
}
