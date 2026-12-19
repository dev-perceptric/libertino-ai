'use client';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState, type FormEvent } from 'react';
import { AuthShell, FormError } from './AuthShell';
import { PasswordField } from './PasswordField';
import { errorMessage, rememberPendingEmail, scribeAuth, siteUrl, SCRIBE_HOME } from '@/lib/scribeAuth';

export function LoginForm() {
  const router = useRouter();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setError('');
    setBusy(true);
    // Better Auth opens callbackURL after a good log-in, and puts it in the fresh link an unconfirmed address gets.
    // The dashboard sends anyone who hasn't finished setup on to the welcome page.
    const { error: failed } = await scribeAuth.signIn.email({ email: email.trim(), password, callbackURL: siteUrl(SCRIBE_HOME) });
    setBusy(false);
    if (failed) {
      if (failed.code === 'EMAIL_NOT_VERIFIED') {
        rememberPendingEmail(email.trim());
        router.push('/scribe/verify');
        return;
      }
      setError(errorMessage(failed));
      return;
    }
    router.push(SCRIBE_HOME);
  };

  return (
    <AuthShell title="Welcome back" lead="Log in to your Libertino account.">
      <form className="sc-form" onSubmit={submit}>
        <div className="sc-field">
          <label htmlFor="email">Email</label>
          <input id="email" type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
        </div>
        <PasswordField autoComplete="current-password" value={password} onChange={setPassword} />
        <div className="sc-row">
          <span />
          <Link href="/scribe/forgot">Forgot your password?</Link>
        </div>
        <FormError message={error} />
        <button className="sc-btn act wide" type="submit" disabled={busy}>
          {busy ? 'Logging in…' : 'Log in'}
        </button>
      </form>
      <p className="sc-switch">
        New to Libertino? <Link href="/scribe/signup">Start free</Link>
      </p>
    </AuthShell>
  );
}
