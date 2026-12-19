'use client';
import Link from 'next/link';
import { useEffect, useState, useSyncExternalStore } from 'react';
import { AuthShell, FormError, FormNote } from './AuthShell';
import { errorMessage, pendingEmail, scribeAuth, siteUrl, SCRIBE_WELCOME } from '@/lib/scribeAuth';

const RESEND_WAIT_SECONDS = 30;
const noChanges = () => () => {};
const SECOND_MS = 1000;

export function VerifyNotice() {
  // Kept in this tab's storage by the sign-up page. Nothing to watch, so the subscription does nothing.
  const email = useSyncExternalStore(noChanges, pendingEmail, () => '');
  const [wait, setWait] = useState(RESEND_WAIT_SECONDS);
  const [note, setNote] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    if (wait <= 0) return;
    const timer = setTimeout(() => setWait(wait - 1), SECOND_MS);
    return () => clearTimeout(timer);
  }, [wait]);

  const resend = async () => {
    setNote('');
    setError('');
    const { error: failed } = await scribeAuth.sendVerificationEmail({ email, callbackURL: siteUrl(SCRIBE_WELCOME) });
    if (failed) setError(errorMessage(failed));
    else setNote('We sent a new link.');
    setWait(RESEND_WAIT_SECONDS);
  };

  return (
    <AuthShell
      title="Check your email"
      lead={
        email ? (
          <>
            We sent a link to <b>{email}</b>. Tap it to confirm your address and finish setting up.
          </>
        ) : (
          'We sent you a link. Tap it to confirm your address and finish setting up.'
        )
      }
    >
      <div className="sc-mail" aria-hidden="true">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6">
          <rect x="3" y="5" width="18" height="14" rx="2" />
          <path d="m4 7 8 6 8-6" />
        </svg>
      </div>
      <div className="sc-form">
        <p className="sc-fine">The link works for 24 hours. Can&apos;t find it? Check your spam folder.</p>
        <FormNote message={note} />
        <FormError message={error} />
        {email ? (
          <p>
            <button className="sc-link" type="button" onClick={resend} disabled={wait > 0}>
              {wait > 0 ? `Send a new link in ${wait}s` : 'Send a new link'}
            </button>
          </p>
        ) : null}
      </div>
      <p className="sc-switch">
        Wrong address? <Link href="/scribe/signup">Sign up again</Link>
      </p>
    </AuthShell>
  );
}
