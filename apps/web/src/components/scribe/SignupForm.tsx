'use client';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useEffect, useState, type FormEvent } from 'react';
import { MAX_NAME_LENGTH, MIN_PASSWORD_LENGTH } from '@libertino/contracts';
import { AuthShell, FormError } from './AuthShell';
import { PasswordField } from './PasswordField';
import { errorMessage, rememberPendingEmail, rememberPickedPlan, scribeAuth, siteUrl, SCRIBE_WELCOME } from '@/lib/scribeAuth';

const PLAN_NAMES: Record<string, string> = { pro: 'Pro', team: 'Team' };

export function SignupForm() {
  const router = useRouter();
  const params = useSearchParams();
  const plan = params.get('plan');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => rememberPickedPlan(plan), [plan]);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setError('');
    setBusy(true);
    const { error: failed } = await scribeAuth.signUp.email({
      name: name.trim(),
      email: email.trim(),
      password,
      callbackURL: siteUrl(SCRIBE_WELCOME),
    });
    setBusy(false);
    if (failed) {
      setError(errorMessage(failed));
      return;
    }
    rememberPendingEmail(email.trim());
    router.push('/scribe/verify');
  };

  const planName = plan ? PLAN_NAMES[plan] : undefined;

  return (
    <AuthShell
      title="Start free"
      lead="20 notes a month, no credit card. Set up takes about a minute."
      foot={
        <>
          By signing up you agree to the <Link href="/terms">Terms</Link> and <Link href="/privacy">Privacy Policy</Link>.
        </>
      }
    >
      {planName ? <p className="sc-plan-tag">You picked {planName}. You can upgrade once you&apos;re in.</p> : null}
      <form className="sc-form" onSubmit={submit} noValidate={false}>
        <div className="sc-field">
          <label htmlFor="name">Full name</label>
          <input id="name" type="text" autoComplete="name" required maxLength={MAX_NAME_LENGTH} value={name} onChange={(e) => setName(e.target.value)} />
        </div>
        <div className="sc-field">
          <label htmlFor="email">Work email</label>
          <input id="email" type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
        </div>
        <PasswordField autoComplete="new-password" value={password} onChange={setPassword} hint={`At least ${MIN_PASSWORD_LENGTH} characters.`} />
        <FormError message={error} />
        <button className="sc-btn act wide" type="submit" disabled={busy}>
          {busy ? 'Creating your account…' : 'Create account'}
        </button>
      </form>
      <p className="sc-switch">
        Already have an account? <Link href="/scribe/login">Log in</Link>
      </p>
    </AuthShell>
  );
}
