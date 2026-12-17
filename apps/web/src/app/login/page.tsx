'use client';
import { SignIn } from '@clerk/react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect } from 'react';
import { FAKE_AUTH, useAccount } from '@/lib/account';

const CHAT_PATH = '/chat/agent';
const SEMIBOLD = 600;
const PILL = '10px';
const EDGE = '0 0 0 1px rgba(233, 237, 245, 0.18)';

// Clerk's sign-in box, restyled to sit on the page like the rest of Libertino: no card, no second title.
const clerkLook = {
  variables: {
    colorPrimary: '#4D7CFF',
    colorPrimaryForeground: '#FFFFFF',
    colorForeground: '#E9EDF5',
    colorMutedForeground: '#8B95A9',
    colorBackground: 'transparent',
    colorInput: '#161D2B',
    colorInputForeground: '#E9EDF5',
    colorBorder: 'rgba(233, 237, 245, 0.26)',
    colorDanger: '#FF5B4F',
    colorRing: '#4D7CFF',
    fontFamily: '"Geist Sans", system-ui, sans-serif',
    fontFamilyButtons: '"Geist Sans", system-ui, sans-serif',
    fontSize: '16px',
    borderRadius: '12px',
  },
  elements: {
    rootBox: { width: '100%' },
    cardBox: { width: '100%', boxShadow: 'none', border: '0', background: 'transparent' },
    card: { boxShadow: 'none', border: '0', background: 'transparent', padding: '4px', gap: '24px' },
    header: { display: 'none' },
    footer: { background: 'transparent', boxShadow: 'none', opacity: 0.7 },
    dividerLine: { background: 'rgba(233, 237, 245, 0.12)' },
    socialButtonsBlockButton: { height: '48px', borderRadius: PILL, background: '#161D2B', boxShadow: EDGE, color: '#E9EDF5', fontWeight: SEMIBOLD },
    formFieldInput: { boxShadow: EDGE, minHeight: '48px', paddingBlock: '12px', borderRadius: PILL, paddingInline: '18px' },
    formButtonPrimary: { height: '48px', borderRadius: PILL, fontWeight: SEMIBOLD, boxShadow: 'none', backgroundImage: 'none', '&::after': { display: 'none' } },
  },
};

export default function LoginPage() {
  const router = useRouter();
  const account = useAccount();

  useEffect(() => {
    if (account.status === 'signed-in') router.replace(CHAT_PATH);
  }, [account.status, router]);

  return (
    <div className="auth">
      <aside className="auth-brand" aria-hidden>
        <span className="auth-brand-mark">Libertino</span>
      </aside>
      <div className="auth-side">
        <header className="auth-top">
          <Link href="/" className="lb-wordmark">Libertino</Link>
        </header>
        <main className="auth-main">
          <h1 className="auth-title">Sign in</h1>
          <div className="auth-form">
            {FAKE_AUTH ? <p>Test sign-in is on.</p> : <SignIn routing="hash" fallbackRedirectUrl={CHAT_PATH} signUpFallbackRedirectUrl={CHAT_PATH} appearance={clerkLook} />}
          </div>
        </main>
        <footer className="auth-foot">
          <Link href="/privacy">Privacy</Link>
          <Link href="/terms">Terms</Link>
        </footer>
      </div>
    </div>
  );
}
