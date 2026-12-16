'use client';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState, type FormEvent } from 'react';
import { getSupabase, sendLoginLink } from '@/lib/supabase';

export default function LoginPage() {
  const router = useRouter();
  const [email, setEmail] = useState('');
  const [state, setState] = useState<'idle' | 'sending' | 'sent'>('idle');
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    getSupabase().auth.getSession().then(({ data }) => {
      if (data.session) router.replace('/');
    });
  }, [router]);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setState('sending');
    setError(null);
    const result = await sendLoginLink(email.trim());
    if (result.error) {
      setError("We couldn't send the link. Check the address and try again.");
      setState('idle');
    } else {
      setState('sent');
    }
  };

  return (
    <main className="page">
      <Link href="/" className="lb-wordmark">Libertino</Link>
      <h1>Sign in</h1>
      {state === 'sent' ? (
        <p role="status">Check your email for a sign-in link. You can close this tab.</p>
      ) : (
        <form className="form" onSubmit={submit}>
          <label htmlFor="email">Email</label>
          <input id="email" type="email" required autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} />
          <button className="btn btn-dark" type="submit" disabled={state === 'sending'}>
            {state === 'sending' ? 'Sending link…' : 'Email me a sign-in link'}
          </button>
          {error ? <p role="alert">{error}</p> : null}
        </form>
      )}
      <p className="quota" style={{ marginTop: 32 }}>
        We store your email, your plan and daily message counts. Your chats stay on your device. <Link href="/privacy">Privacy</Link>
      </p>
    </main>
  );
}
